//! IMAP istemcisi: Node `ImapBackend` (src/imap.js) işlemlerinin veritabanından bağımsız karşılığı.
//! Veritabanı, kilitler ve kural/olay işleri çekirdekte kalır; bu katman sunucuyla konuşur ve sonuç döner.

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use async_imap::imap_proto::{self, AttributeValue, MailboxDatum, MessageSection, NameAttribute, Response, ResponseCode, SectionPath, Status};
use async_imap::imap_proto::rfc4315::UidSetMember;
use async_imap::{Authenticator, Client, Session};
use futures_util::TryStreamExt;
use tokio::io::AsyncWriteExt;

use crate::config::{AccountConfig, Auth, Security, Timeouts};
use crate::error::{from_imap, ErrorKind, MailError, Result};
use crate::net::{self, within, Conn};
use crate::parse::{parse_message, ParsedMessage};
use crate::roles::{assign_roles, Folder, ListEntry, Role};
use crate::structure::{self, assemble_lazy, lazy_fetch_keys, lazy_parts, BodyPart};
use crate::mutf7;

/// Sunucunun yetenekleri (CAPABILITY, giriş sonrası).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Capabilities {
    /// X-GM-EXT-1: Gmail uzantıları (X-GM-MSGID, X-GM-THRID, X-GM-LABELS).
    pub gmail: bool,
    pub idle: bool,
    pub condstore: bool,
    pub qresync: bool,
    /// MOVE (RFC 6851); yoksa COPY + \Deleted + EXPUNGE.
    pub move_cmd: bool,
    /// UIDPLUS (RFC 4315): COPYUID/APPENDUID ve UID EXPUNGE.
    pub uidplus: bool,
    pub special_use: bool,
}

/// Bayraklar (yalnız Kumru'nun kullandıkları).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Flags {
    pub seen: bool,
    pub flagged: bool,
    pub answered: bool,
    pub draft: bool,
    pub deleted: bool,
}

impl Flags {
    fn from_names<'a>(names: impl IntoIterator<Item = &'a str>) -> Flags {
        let mut f = Flags::default();
        for n in names {
            match n.to_ascii_lowercase().as_str() {
                "\\seen" => f.seen = true,
                "\\flagged" => f.flagged = true,
                "\\answered" => f.answered = true,
                "\\draft" => f.draft = true,
                "\\deleted" => f.deleted = true,
                _ => {}
            }
        }
        f
    }

    /// Kumru'nun eşitlediği üç bayrak aynı mı (Node: seen/flagged/answered).
    pub fn same_tracked(&self, o: &Flags) -> bool {
        (self.seen, self.flagged, self.answered) == (o.seen, o.flagged, o.answered)
    }
}

/// Eşitlemeden önce yereldeki durum (çekirdek veritabanından doldurur).
#[derive(Debug, Clone, Default)]
pub struct LocalFolder {
    pub uidvalidity: Option<u32>,
    /// Son eşitlemede sunucunun HIGHESTMODSEQ değeri (CONDSTORE varsa).
    pub highest_modseq: Option<u64>,
    /// Yerelde bilinen postalar: uid + bayraklar.
    pub messages: Vec<(u32, Flags)>,
}

/// Tek FETCH komutundaki posta sayısı. Her küme 2 gidiş-dönüş (yapı + gövde); büyük ekler zaten tembel indiğinden 100 posta
/// komut zaman aşımına sığar. Çekirdek de eşitlemede aynı kümeyi tek SQLite işlemine yazar.
pub const FETCH_CHUNK: usize = 100;

/// Bir klasörün sunucu ile farkı. Çekirdek bunu veritabanına uygular, sonra `new_uids` için `fetch_messages` çağırır.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FolderDelta {
    pub uidvalidity: u32,
    /// UIDVALIDITY değişti: yereldeki TÜM uid'ler geçersiz, klasörün yerel önbelleği silinmeli (RFC 4549 4.1).
    /// Bu durumda `removed` boştur ve `new_uids` ilk eşitleme gibi hesaplanmıştır.
    pub reset: bool,
    pub exists: u32,
    pub highest_modseq: Option<u64>,
    /// Sunucuda artık olmayan uid'ler.
    pub removed: Vec<u32>,
    /// Bayrağı değişen postalar (yeni bayraklarla).
    pub changed_flags: Vec<(u32, Flags)>,
    /// İndirilmesi gereken yeni uid'ler, artan sırada.
    pub new_uids: Vec<u32>,
    /// Gmail: uid -> X-GM-MSGID (bu eşitlemede görülenler). 64 bit, JS Number'a sığmaz: metin olarak saklayın.
    pub gm_msgids: Vec<(u32, u64)>,
}

/// İndirilmiş ve ayrıştırılmış posta.
#[derive(Debug, Clone)]
pub struct FetchedMessage {
    pub uid: u32,
    pub flags: Flags,
    pub size: u32,
    pub gm_msgid: Option<u64>,
    pub gm_thrid: Option<u64>,
    /// Büyük ekler atlandı (ekin `part` alanı dolu, `content` boş).
    pub lazy: bool,
    pub structure: Option<BodyPart>,
    pub parsed: ParsedMessage,
}

/// Taşıma türü. Gmail'de "Tüm Postalar"dan Çöp/Spam dışına taşımak aslında etiket eklemektir: COPY
/// (MOVE'un kaynakta yaptığı silme, hesabın IMAP "expunge" ayarına göre postayı çöpe atabilir). Node `move()` ile aynı.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Transfer {
    Move,
    Copy,
}

pub fn transfer_for(gmail: bool, source: Option<Role>, dest: Option<Role>) -> Transfer {
    if gmail && source == Some(Role::Archive) && !matches!(dest, Some(Role::Trash | Role::Spam)) {
        Transfer::Copy
    } else {
        Transfer::Move
    }
}

#[derive(Debug, Default)]
struct FetchData {
    uid: Option<u32>,
    flags: Option<Flags>,
    size: Option<u32>,
    gm_msgid: Option<u64>,
    gm_thrid: Option<u64>,
    structure: Option<BodyPart>,
    /// "" = BODY[], "HEADER", "1.2" ...
    sections: Vec<(String, Vec<u8>)>,
}

impl FetchData {
    fn section(&self, key: &str) -> Option<&[u8]> {
        self.sections.iter().find(|(k, _)| k.eq_ignore_ascii_case(key)).map(|(_, v)| v.as_slice())
    }
}

#[derive(Debug, Default)]
struct Reply {
    fetches: Vec<FetchData>,
    search: Vec<u32>,
    /// COPYUID: (eski uid'ler, yeni uid'ler)
    copyuid: Option<(Vec<u32>, Vec<u32>)>,
    appenduid: Option<u32>,
}

fn expand(set: &[UidSetMember]) -> Vec<u32> {
    set.iter()
        .flat_map(|m| match m {
            UidSetMember::Uid(u) => vec![*u],
            UidSetMember::UidRange(r) => r.clone().collect(),
        })
        .collect()
}

fn note_code(code: &Option<ResponseCode<'_>>, reply: &mut Reply) {
    match code {
        Some(ResponseCode::CopyUid(_, from, to)) => reply.copyuid = Some((expand(from), expand(to))),
        Some(ResponseCode::AppendUid(_, uids)) => reply.appenduid = expand(uids).first().copied(),
        _ => {}
    }
}

fn section_key(s: &Option<SectionPath>) -> String {
    match s {
        None => String::new(),
        Some(SectionPath::Full(MessageSection::Header)) => "HEADER".into(),
        Some(SectionPath::Full(MessageSection::Text)) => "TEXT".into(),
        Some(SectionPath::Full(MessageSection::Mime)) => "MIME".into(),
        Some(SectionPath::Part(p, sub)) => {
            let base = p.iter().map(u32::to_string).collect::<Vec<_>>().join(".");
            match sub {
                None => base,
                Some(MessageSection::Header) => format!("{base}.HEADER"),
                Some(MessageSection::Text) => format!("{base}.TEXT"),
                Some(MessageSection::Mime) => format!("{base}.MIME"),
            }
        }
    }
}

fn fetch_data(attrs: &[AttributeValue<'_>]) -> FetchData {
    let mut d = FetchData::default();
    for a in attrs {
        match a {
            AttributeValue::Uid(u) => d.uid = Some(*u),
            AttributeValue::Flags(f) => d.flags = Some(Flags::from_names(f.iter().map(|x| x.as_ref()))),
            AttributeValue::Rfc822Size(s) => d.size = Some(*s),
            AttributeValue::GmailMsgId(id) => d.gm_msgid = Some(*id),
            AttributeValue::GmailThrId(id) => d.gm_thrid = Some(*id),
            AttributeValue::BodyStructure(bs) => d.structure = Some(structure::from_imap(bs)),
            AttributeValue::BodySection { section, data, .. } => d.sections.push((section_key(section), data.as_deref().unwrap_or_default().to_vec())),
            AttributeValue::Rfc822(data) => d.sections.push((String::new(), data.as_deref().unwrap_or_default().to_vec())),
            AttributeValue::Rfc822Header(data) => d.sections.push(("HEADER".into(), data.as_deref().unwrap_or_default().to_vec())),
            _ => {}
        }
    }
    d
}

/// UID listesini IMAP kümesine çevirir: [1,2,3,7] -> "1:3,7".
pub(crate) fn uid_set(uids: &[u32]) -> String {
    let mut v: Vec<u32> = uids.to_vec();
    v.sort_unstable();
    v.dedup();
    let mut out: Vec<String> = Vec::new();
    let mut i = 0;
    while i < v.len() {
        let mut j = i;
        while j + 1 < v.len() && v[j + 1] == v[j] + 1 {
            j += 1;
        }
        out.push(if i == j { v[i].to_string() } else { format!("{}:{}", v[i], v[j]) });
        i = j + 1;
    }
    out.join(",")
}

/// IMAP dizgesi: değiştirilmiş UTF-7 + tırnak. CR/LF reddedilir (komut enjeksiyonu).
pub(crate) fn quote_mailbox(path: &str) -> Result<String> {
    if path.contains(['\r', '\n', '\0']) {
        return Err(MailError::new(ErrorKind::InvalidInput, "klasör adında satır sonu olamaz"));
    }
    let enc = mutf7::encode(path);
    Ok(format!("\"{}\"", enc.replace('\\', "\\\\").replace('"', "\\\"")))
}

fn flag_list(flags: &[&str]) -> Result<String> {
    if flags.iter().any(|f| !f.starts_with('\\') || f[1..].is_empty() || !f[1..].bytes().all(|b| b.is_ascii_alphanumeric())) {
        return Err(MailError::new(ErrorKind::InvalidInput, "geçersiz bayrak"));
    }
    Ok(flags.join(" "))
}

struct XOAuth2 {
    payload: Option<String>,
}

impl Authenticator for XOAuth2 {
    type Response = Vec<u8>;
    // İlk çağrıda SASL dizgesi; sunucu hata ayrıntısı (base64 JSON) gönderirse boş yanıt verilir, sunucu NO döner.
    fn process(&mut self, _challenge: &[u8]) -> Vec<u8> {
        self.payload.take().map(String::into_bytes).unwrap_or_default()
    }
}

/// XOAUTH2 SASL dizgesi (Google belgesi): "user=" + kullanıcı + ^A + "auth=Bearer " + anahtar + ^A^A.
pub fn xoauth2_string(user: &str, token: &str) -> String {
    format!("user={user}\x01auth=Bearer {token}\x01\x01")
}

/// Hesap başına bir eylem/eşitleme bağlantısı. Tüm çağrılar `&mut self`: aynı bağlantıda sıraya girer.
/// Ağ/zaman aşımı hatasından sonra `is_usable()` false olur; çağıran yeni bağlantı kurar.
pub struct ImapClient {
    session: Option<Session<Conn>>,
    caps: Capabilities,
    timeouts: Timeouts,
    selected: Option<String>,
    broken: bool,
}

impl std::fmt::Debug for ImapClient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ImapClient").field("caps", &self.caps).field("selected", &self.selected).field("broken", &self.broken).finish()
    }
}

async fn greet(client: &mut Client<Conn>) -> Result<()> {
    match client.read_response().await {
        Ok(Some(r)) => match r.parsed() {
            Response::Data { status: Status::Bye, outcome } => {
                Err(MailError::from_server_text(outcome.information.as_deref().unwrap_or("BYE"), ErrorKind::Network))
            }
            _ => Ok(()),
        },
        Ok(None) => Err(MailError::new(ErrorKind::Network, "sunucu karşılama göndermeden kapattı")),
        Err(e) => Err(crate::error::from_io(&e)),
    }
}

async fn open(cfg: &AccountConfig) -> Result<Client<Conn>> {
    let s = &cfg.imap;
    net::check_server(s)?;
    let tcp = net::tcp(&s.host, s.port).await?;
    match s.security {
        Security::Tls => {
            let mut c = Client::new(net::tls(&s.host, tcp).await?);
            greet(&mut c).await?;
            Ok(c)
        }
        Security::None => {
            let mut c = Client::new(Box::new(tcp) as Conn);
            greet(&mut c).await?;
            Ok(c)
        }
        Security::StartTls => {
            let mut c = Client::new(Box::new(tcp) as Conn);
            greet(&mut c).await?;
            c.run_command_and_check_ok("STARTTLS", None).await.map_err(|e| MailError::new(ErrorKind::Tls, format!("STARTTLS: {e}")))?;
            let inner = c.into_inner();
            // STARTTLS sonrası karşılama satırı yok: doğrudan giriş.
            Ok(Client::new(net::tls(&s.host, inner).await?))
        }
    }
}

async fn login(client: Client<Conn>, cfg: &AccountConfig) -> Result<Session<Conn>> {
    let user = &cfg.credentials.username;
    let r = match &cfg.credentials.auth {
        Auth::Password(p) => client.login(user, p).await,
        Auth::XOAuth2(t) => client.authenticate("XOAUTH2", XOAuth2 { payload: Some(xoauth2_string(user, t)) }).await,
    };
    r.map_err(|(e, _)| from_imap(e, ErrorKind::Auth))
}

impl ImapClient {
    /// Bağlan + kimlik doğrula + yetenekleri oku. Hata sınıfları: kimlik, ağ, TLS, zaman aşımı, sunucu adı.
    pub async fn connect(cfg: &AccountConfig) -> Result<ImapClient> {
        let t = cfg.timeouts;
        let mut session = within(t.connect, "IMAP bağlantısı", async {
            let client = open(cfg).await?;
            login(client, cfg).await
        })
        .await?;
        let caps = within(t.command, "CAPABILITY", async { session.capabilities().await.map_err(|e| from_imap(e, ErrorKind::Protocol)) }).await?;
        let caps = Capabilities {
            gmail: caps.has_str("X-GM-EXT-1"),
            idle: caps.has_str("IDLE"),
            condstore: caps.has_str("CONDSTORE") || caps.has_str("QRESYNC"),
            qresync: caps.has_str("QRESYNC"),
            move_cmd: caps.has_str("MOVE"),
            uidplus: caps.has_str("UIDPLUS"),
            special_use: caps.has_str("SPECIAL-USE"),
        };
        Ok(ImapClient { session: Some(session), caps, timeouts: t, selected: None, broken: false })
    }

    pub fn capabilities(&self) -> &Capabilities {
        &self.caps
    }

    /// Gmail mi (X-GM-EXT-1). Node: `accounts.is_gmail`.
    pub fn is_gmail(&self) -> bool {
        self.caps.gmail
    }

    /// Bağlantı hâlâ kullanılabilir mi (Node imapflow `usable`).
    pub fn is_usable(&self) -> bool {
        self.session.is_some() && !self.broken
    }

    fn s(&mut self) -> Result<&mut Session<Conn>> {
        if self.broken {
            return Err(MailError::new(ErrorKind::Network, "bağlantı kullanılamaz; yeniden bağlanın"));
        }
        self.session.as_mut().ok_or_else(|| MailError::new(ErrorKind::Network, "bağlantı kapalı"))
    }

    fn note<T>(&mut self, r: &Result<T>) {
        if let Err(e) = r {
            if matches!(e.kind, ErrorKind::Network | ErrorKind::Timeout | ErrorKind::Tls) {
                self.broken = true;
                self.selected = None;
            }
        }
    }

    /// Komutu gönderir, etiketli yanıta kadar okur. NO/BAD -> `Protocol` (metin sınıflandırılır).
    async fn raw(&mut self, cmd: &str) -> Result<Reply> {
        let s = self.s()?;
        let id = s.run_command(cmd).await.map_err(|e| from_imap(e, ErrorKind::Protocol))?;
        collect(s, &id).await
    }

    async fn select(&mut self, path: &str) -> Result<async_imap::types::Mailbox> {
        let cond = self.caps.condstore;
        let enc = mutf7::encode(path);
        let s = self.s()?;
        let r = if cond { s.select_condstore(&enc).await } else { s.select(&enc).await };
        let mb = r.map_err(|e| from_imap(e, ErrorKind::Protocol))?;
        self.selected = Some(path.to_string());
        Ok(mb)
    }

    async fn ensure_selected(&mut self, path: &str) -> Result<()> {
        if self.selected.as_deref() != Some(path) {
            self.select(path).await?;
        }
        Ok(())
    }

    /// Klasör listesi ve rolleri (SPECIAL-USE; ada göre tahmin yalnız yedek). \Noselect klasörler alınmaz.
    pub async fn list_folders(&mut self) -> Result<Vec<Folder>> {
        let t = self.timeouts.command;
        let gmail = self.caps.gmail;
        let r = within(t, "LIST", async {
            let s = self.s()?;
            let names: Vec<_> = s.list(Some(""), Some("*")).await.map_err(|e| from_imap(e, ErrorKind::Protocol))?.try_collect().await.map_err(|e| from_imap(e, ErrorKind::Protocol))?;
            let mut entries = Vec::new();
            for n in &names {
                let attrs = n.attributes();
                if attrs.iter().any(|a| matches!(a, NameAttribute::NoSelect)) || attrs.iter().any(|a| matches!(a, NameAttribute::Extension(x) if x.eq_ignore_ascii_case("\\NonExistent"))) {
                    continue;
                }
                let special = attrs.iter().find_map(|a| match a {
                    NameAttribute::All => Some("\\All".to_string()),
                    NameAttribute::Archive => Some("\\Archive".to_string()),
                    NameAttribute::Drafts => Some("\\Drafts".to_string()),
                    NameAttribute::Flagged => Some("\\Flagged".to_string()),
                    NameAttribute::Junk => Some("\\Junk".to_string()),
                    NameAttribute::Sent => Some("\\Sent".to_string()),
                    NameAttribute::Trash => Some("\\Trash".to_string()),
                    NameAttribute::Extension(x) if x.eq_ignore_ascii_case("\\Important") => Some("\\Important".to_string()),
                    _ => None,
                });
                entries.push(ListEntry { path: mutf7::decode(n.name()), delimiter: n.delimiter().map(str::to_string), special_use: special });
            }
            Ok(assign_roles(entries, gmail))
        })
        .await;
        self.note(&r);
        r
    }

    /// Klasörü eşitler (Node `syncFolder`'ın sunucu kısmı). `limit`: ilk eşitlemede en çok kaç yeni posta (Node `sync_limit`).
    /// CONDSTORE varsa ve önceki HIGHESTMODSEQ biliniyorsa yalnız değişen bayraklar istenir.
    pub async fn sync_folder(&mut self, path: &str, local: &LocalFolder, limit: u32) -> Result<FolderDelta> {
        let t = self.timeouts.command;
        let r = within(t, "eşitleme", self.sync_inner(path, local, limit)).await;
        self.note(&r);
        r
    }

    async fn sync_inner(&mut self, path: &str, local: &LocalFolder, limit: u32) -> Result<FolderDelta> {
        let mb = self.select(path).await?;
        let uv = mb.uid_validity.unwrap_or(0);
        let reset = local.uidvalidity.is_some_and(|old| old != uv);
        let known: HashMap<u32, Flags> = if reset { HashMap::new() } else { local.messages.iter().copied().collect() };
        let mut delta = FolderDelta { uidvalidity: uv, reset, exists: mb.exists, highest_modseq: mb.highest_modseq, ..Default::default() };
        let gm = if self.caps.gmail { " X-GM-MSGID" } else { "" };
        let min_uid = known.keys().min().copied();
        // uid -> bayrak (None: bayrağı bu turda sorulmadı, CONDSTORE'da değişmeyenler)
        let mut remote: HashMap<u32, Option<Flags>> = HashMap::new();
        if mb.exists > 0 {
            match min_uid {
                Some(min) if self.caps.condstore && local.highest_modseq.is_some() && mb.highest_modseq.is_some() => {
                    // "min:*": min'den büyük uid yoksa sunucu kalan en yüksek (daha eski) uid'i döner; o eşleşmez.
                    for u in self.raw(&format!("UID SEARCH UID {min}:*")).await?.search.into_iter().filter(|u| *u >= min) {
                        remote.insert(u, None);
                    }
                    let since = local.highest_modseq.unwrap_or(0);
                    if mb.highest_modseq != Some(since) {
                        for f in self.raw(&format!("UID FETCH {min}:* (UID FLAGS) (CHANGEDSINCE {since})")).await?.fetches {
                            if let (Some(u), Some(fl)) = (f.uid, f.flags) {
                                if remote.contains_key(&u) {
                                    remote.insert(u, Some(fl));
                                }
                            }
                        }
                    }
                }
                Some(min) => {
                    for f in self.raw(&format!("UID FETCH {min}:* (UID FLAGS{gm})")).await?.fetches {
                        // "min:*": min'den büyük uid yoksa sunucu en son postayı döner; o eşleşmez.
                        if let Some(u) = f.uid.filter(|u| *u >= min) {
                            remote.insert(u, Some(f.flags.unwrap_or_default()));
                            if let Some(g) = f.gm_msgid {
                                delta.gm_msgids.push((u, g));
                            }
                        }
                    }
                }
                None => {
                    let from = mb.exists.saturating_sub(limit.max(1)) + 1;
                    for f in self.raw(&format!("FETCH {from}:* (UID FLAGS{gm})")).await?.fetches {
                        if let Some(u) = f.uid {
                            remote.insert(u, Some(f.flags.unwrap_or_default()));
                            if let Some(g) = f.gm_msgid {
                                delta.gm_msgids.push((u, g));
                            }
                        }
                    }
                }
            }
        }
        // \Deleted işaretli (başka istemcide silinmiş, henüz EXPUNGE edilmemiş) posta silinmiş sayılır: indirilmez, yerelde kalmaz.
        remote.retain(|_, f| !f.as_ref().is_some_and(|f| f.deleted));
        let mut removed: Vec<u32> = known.keys().filter(|u| !remote.contains_key(u)).copied().collect();
        removed.sort_unstable();
        delta.removed = removed;
        let mut changed: Vec<(u32, Flags)> = remote
            .iter()
            .filter_map(|(u, f)| match (known.get(u), f) {
                (Some(old), Some(new)) if !old.same_tracked(new) => Some((*u, *new)),
                _ => None,
            })
            .collect();
        changed.sort_unstable_by_key(|(u, _)| *u);
        delta.changed_flags = changed;
        let mut fresh: Vec<u32> = remote.keys().filter(|u| !known.contains_key(u)).copied().collect();
        fresh.sort_unstable();
        // CONDSTORE yolunda yeni postaların Gmail kimliği ayrıca istenir (tekilleştirme indirmeden önce yapılsın).
        if self.caps.gmail && !fresh.is_empty() && delta.gm_msgids.is_empty() {
            for f in self.raw(&format!("UID FETCH {} (UID X-GM-MSGID)", uid_set(&fresh))).await?.fetches {
                if let (Some(u), Some(g)) = (f.uid, f.gm_msgid) {
                    delta.gm_msgids.push((u, g));
                }
            }
        }
        delta.gm_msgids.sort_unstable();
        delta.new_uids = fresh;
        Ok(delta)
    }

    /// Postaları indirip ayrıştırır (Node `fetchInto`). Önce BODYSTRUCTURE + boyut; `lazy_threshold` baytı aşan postalarda
    /// eşiği aşan ekler atlanır (parça parça BODY.PEEK). Her şey PEEK ile: \Seen konmaz. 0 = tembel indirme kapalı.
    pub async fn fetch_messages(&mut self, path: &str, uids: &[u32], lazy_threshold: u64) -> Result<Vec<FetchedMessage>> {
        let t = self.timeouts.command;
        let mut out = Vec::new();
        for chunk in uids.chunks(FETCH_CHUNK) {
            let r = within(t, "posta indirme", self.fetch_chunk(path, chunk, lazy_threshold)).await;
            self.note(&r);
            out.extend(r?);
        }
        out.sort_by_key(|m| m.uid);
        Ok(out)
    }

    async fn fetch_chunk(&mut self, path: &str, uids: &[u32], threshold: u64) -> Result<Vec<FetchedMessage>> {
        self.ensure_selected(path).await?;
        let gm = if self.caps.gmail { " X-GM-MSGID X-GM-THRID" } else { "" };
        let metas = self.raw(&format!("UID FETCH {} (UID FLAGS RFC822.SIZE BODYSTRUCTURE{gm})", uid_set(uids))).await?.fetches;
        let mut full = Vec::new();
        let mut lazy = Vec::new();
        for m in metas.into_iter().filter(|m| m.uid.is_some()) {
            let skip: HashSet<String> = match (&m.structure, u64::from(m.size.unwrap_or(0)) > threshold && threshold > 0) {
                (Some(bs), true) => lazy_parts(bs, threshold).into_iter().collect(),
                _ => HashSet::new(),
            };
            if skip.is_empty() { full.push(m) } else { lazy.push((m, skip)) }
        }
        let mut sources: HashMap<u32, (Vec<u8>, bool)> = HashMap::new();
        if !full.is_empty() {
            let set: Vec<u32> = full.iter().filter_map(|m| m.uid).collect();
            for f in self.raw(&format!("UID FETCH {} (UID BODY.PEEK[])", uid_set(&set))).await?.fetches {
                if let (Some(u), Some(src)) = (f.uid, f.section("")) {
                    sources.insert(u, (src.to_vec(), false));
                }
            }
        }
        for (m, skip) in &lazy {
            let uid = m.uid.unwrap_or(0);
            let bs = m.structure.as_ref().expect("tembel posta BODYSTRUCTURE'lıdır");
            let keys = lazy_fetch_keys(bs, skip);
            let items: String = keys.iter().map(|k| format!(" BODY.PEEK[{k}]")).collect();
            let assembled = match self.raw(&format!("UID FETCH {uid} (UID BODY.PEEK[HEADER]{items})")).await {
                Ok(r) => r.fetches.into_iter().find(|f| f.uid == Some(uid)).and_then(|f| {
                    let parts: HashMap<String, Vec<u8>> = keys.iter().filter_map(|k| f.section(k).map(|v| (k.clone(), v.to_vec()))).collect();
                    assemble_lazy(f.section("HEADER")?, bs, &parts, skip).ok()
                }),
                Err(e) if !self.is_usable() => return Err(e),
                Err(_) => None,
            };
            match assembled {
                Some(src) => {
                    sources.insert(uid, (src, true));
                }
                // Sunucu parça parça vermediyse (bozuk yapı, eksik yanıt) postanın tamamı indirilir.
                None => {
                    if let Some(f) = self.raw(&format!("UID FETCH {uid} (UID BODY.PEEK[])")).await?.fetches.into_iter().find(|f| f.uid == Some(uid)) {
                        if let Some(src) = f.section("") {
                            sources.insert(uid, (src.to_vec(), false));
                        }
                    }
                }
            }
        }
        let mut out = Vec::new();
        for m in full.into_iter().chain(lazy.into_iter().map(|(m, _)| m)) {
            let uid = m.uid.unwrap_or(0);
            let Some((raw, is_lazy)) = sources.remove(&uid) else { continue };
            out.push(FetchedMessage {
                uid,
                flags: m.flags.unwrap_or_default(),
                size: m.size.unwrap_or(raw.len() as u32),
                gm_msgid: m.gm_msgid,
                gm_thrid: m.gm_thrid,
                lazy: is_lazy,
                parsed: parse_message(&raw, is_lazy),
                structure: m.structure,
            });
        }
        Ok(out)
    }

    /// Tembel ekin içeriğini çözülmüş olarak indirir (BODY.PEEK: \Seen konmaz). `on_progress(alınan kodlu bayt)`.
    /// shortcut: parça tek istekte iner, ilerleme bir kez bildirilir. Dilimli istek (`BODY.PEEK[2]<0.n>`) GreenMail 2.1.9'un
    /// `BODY[2]<0>{n}` yanıtındaki eksik boşluk yüzünden ayrıştırılamıyor; yüzlerce MB'lık eklerde bellek sorun olursa
    /// dilimli indirme yetenek denetimiyle açılmalı.
    pub async fn fetch_part(&mut self, path: &str, uid: u32, part: &str, mut on_progress: impl FnMut(u64) + Send) -> Result<Vec<u8>> {
        if part.is_empty() || !part.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
            return Err(MailError::new(ErrorKind::InvalidInput, "geçersiz parça numarası"));
        }
        let t = self.timeouts.command;
        let r = within(t, "parça indirme", async {
            self.ensure_selected(path).await?;
            let r = self.raw(&format!("UID FETCH {uid} (UID BODYSTRUCTURE BODY.PEEK[{part}])")).await?;
            let f = r.fetches.into_iter().find(|f| f.uid == Some(uid));
            let node = f.as_ref().and_then(|f| f.structure.as_ref()).and_then(|b| b.find(part).cloned());
            match (node, f.as_ref().and_then(|f| f.section(part))) {
                (Some(n), Some(data)) => Ok((n, data.to_vec())),
                _ => Err(MailError::new(ErrorKind::NotFound, format!("parça sunucuda bulunamadı: {uid}/{part}"))),
            }
        })
        .await;
        self.note(&r);
        let (node, data) = r?;
        on_progress(data.len() as u64);
        Ok(decode_transfer(&data, node.encoding.as_deref()))
    }

    /// Postanın ham kaynağı (.eml), PEEK ile.
    pub async fn fetch_source(&mut self, path: &str, uid: u32) -> Result<Option<Vec<u8>>> {
        let t = self.timeouts.command;
        let r = within(t, "kaynak indirme", async {
            self.ensure_selected(path).await?;
            let r = self.raw(&format!("UID FETCH {uid} (UID BODY.PEEK[])")).await?;
            Ok(r.fetches.into_iter().find(|f| f.uid == Some(uid)).and_then(|f| f.section("").map(<[u8]>::to_vec)))
        })
        .await;
        self.note(&r);
        r
    }

    /// `below` uid'inden küçük en yeni `count` uid (Node `loadOlder`); sonra `fetch_messages` çağrılır.
    pub async fn uids_below(&mut self, path: &str, below: u32, count: usize) -> Result<Vec<u32>> {
        if below <= 1 || count == 0 {
            return Ok(Vec::new());
        }
        let t = self.timeouts.command;
        let r = within(t, "eski postalar", async {
            self.ensure_selected(path).await?;
            // \Deleted işaretli (EXPUNGE edilmemiş) posta silinmiş sayılır: sync_folder ile aynı kural.
            let mut v = self.raw(&format!("UID SEARCH UID 1:{} UNDELETED", below - 1)).await?.search;
            v.retain(|u| *u < below);
            v.sort_unstable();
            let skip = v.len().saturating_sub(count);
            Ok(v.split_off(skip))
        })
        .await;
        self.note(&r);
        r
    }

    /// Okundu / yıldız ekle-kaldır: `UID STORE +FLAGS.SILENT` / `-FLAGS.SILENT` (RFC 4549: FLAGS ile toptan yazma yok).
    pub async fn set_flags(&mut self, path: &str, uids: &[u32], seen: Option<bool>, flagged: Option<bool>) -> Result<()> {
        if uids.is_empty() {
            return Ok(());
        }
        let t = self.timeouts.command;
        let r = within(t, "bayrak", async {
            self.ensure_selected(path).await?;
            for (flag, on) in [("\\Seen", seen), ("\\Flagged", flagged)] {
                if let Some(on) = on {
                    self.raw(&format!("UID STORE {} {}FLAGS.SILENT ({flag})", uid_set(uids), if on { '+' } else { '-' })).await?;
                }
            }
            Ok(())
        })
        .await;
        self.note(&r);
        r
    }

    /// Taşı. Dönen: eski uid -> yeni uid (UIDPLUS yoksa boş; yeni uid sonraki eşitlemede bulunur).
    /// MOVE yoksa COPY + \Deleted + EXPUNGE (UIDPLUS varsa yalnız bu uid'ler için UID EXPUNGE).
    pub async fn move_messages(&mut self, path: &str, uids: &[u32], dest: &str) -> Result<HashMap<u32, u32>> {
        self.transfer(path, uids, dest, Transfer::Move).await
    }

    /// Kopyala (Gmail'de etiket ekleme). Dönen: eski uid -> yeni uid.
    pub async fn copy_messages(&mut self, path: &str, uids: &[u32], dest: &str) -> Result<HashMap<u32, u32>> {
        self.transfer(path, uids, dest, Transfer::Copy).await
    }

    async fn transfer(&mut self, path: &str, uids: &[u32], dest: &str, how: Transfer) -> Result<HashMap<u32, u32>> {
        if uids.is_empty() {
            return Ok(HashMap::new());
        }
        let t = self.timeouts.command;
        let r = within(t, "taşıma", async {
            self.ensure_selected(path).await?;
            let set = uid_set(uids);
            let d = quote_mailbox(dest)?;
            let reply = if how == Transfer::Move && self.caps.move_cmd {
                self.raw(&format!("UID MOVE {set} {d}")).await?
            } else {
                if how == Transfer::Move {
                    self.check_expunge_safe(uids).await?; // kopyalamadan ÖNCE: yarım taşıma (çift kopya) kalmasın
                }
                let r = self.raw(&format!("UID COPY {set} {d}")).await?;
                if how == Transfer::Move {
                    self.expunge(&set).await?;
                }
                r
            };
            Ok(reply.copyuid.map(|(a, b)| a.into_iter().zip(b).collect()).unwrap_or_default())
        })
        .await;
        self.note(&r);
        r
    }

    /// UIDPLUS yoksa düz EXPUNGE seçili kutudaki \Deleted işaretli HER postayı kalıcı siler (RFC 4315'in çözdüğü sorun).
    /// Kutuda bizim sileceklerimiz dışında \Deleted posta varsa (başka istemci işaretlemiş) kutuya dokunmadan hata döner.
    // shortcut: denetim ile EXPUNGE arasında başka istemci yeni posta işaretlerse o da silinir; UIDPLUS'sız sunucuda kapatılamaz.
    async fn check_expunge_safe(&mut self, uids: &[u32]) -> Result<()> {
        if self.caps.uidplus {
            return Ok(());
        }
        let others = self.raw("UID SEARCH DELETED").await?.search.into_iter().filter(|u| !uids.contains(u)).count();
        if others > 0 {
            return Err(MailError::new(ErrorKind::Protocol, format!("sunucu UIDPLUS desteklemiyor ve klasörde silinmek üzere işaretli {others} başka posta var; onları silmemek için işlem yapılmadı")));
        }
        Ok(())
    }

    async fn expunge(&mut self, set: &str) -> Result<()> {
        self.raw(&format!("UID STORE {set} +FLAGS.SILENT (\\Deleted)")).await?;
        if self.caps.uidplus { self.raw(&format!("UID EXPUNGE {set}")).await? } else { self.raw("EXPUNGE").await? };
        Ok(())
    }

    /// Kalıcı sil (\Deleted + EXPUNGE). Gmail'de "sil" = Çöp'e TAŞI; bu yalnız Çöp/Spam içinde kullanılmalı.
    pub async fn delete_permanently(&mut self, path: &str, uids: &[u32]) -> Result<()> {
        if uids.is_empty() {
            return Ok(());
        }
        let t = self.timeouts.command;
        let r = within(t, "silme", async {
            self.ensure_selected(path).await?;
            self.check_expunge_safe(uids).await?;
            self.expunge(&uid_set(uids)).await
        })
        .await;
        self.note(&r);
        r
    }

    /// Klasör oluşturur; yolu döner.
    pub async fn create_folder(&mut self, name: &str) -> Result<String> {
        let t = self.timeouts.command;
        let r = within(t, "klasör oluşturma", async {
            let q = quote_mailbox(name)?;
            self.raw(&format!("CREATE {q}")).await?;
            Ok(name.to_string())
        })
        .await;
        self.note(&r);
        r
    }

    /// Postayı klasöre ekler (Gönderilenler/Taslaklar). Dönen: yeni uid (APPENDUID; UIDPLUS yoksa `None`).
    /// Gmail: SMTP ile gönderilen posta Gönderilenler'e kendiliğinden düşer; Gmail'de Gönderilenler'e APPEND YAPMAYIN
    /// (çift kopya). Bu kural çağıranındır (Node `appendSent`).
    pub async fn append(&mut self, path: &str, raw: &[u8], flags: &[&str]) -> Result<Option<u32>> {
        let t = self.timeouts.command;
        let r = within(t, "APPEND", async {
            let q = quote_mailbox(path)?;
            let fl = flag_list(flags)?;
            let s = self.s()?;
            let id = s.run_command(format!("APPEND {q} ({fl}) {{{}}}", raw.len())).await.map_err(|e| from_imap(e, ErrorKind::Protocol))?;
            match s.read_response().await.map_err(|e| crate::error::from_io(&e))? {
                Some(r) => match r.parsed() {
                    Response::Continue(_) => {}
                    Response::Done { outcome, .. } => {
                        return Err(MailError::from_server_text(outcome.information.as_deref().unwrap_or("APPEND reddedildi"), ErrorKind::Protocol))
                    }
                    _ => return Err(MailError::new(ErrorKind::Protocol, "APPEND: beklenmeyen yanıt")),
                },
                None => return Err(MailError::new(ErrorKind::Network, "bağlantı koptu")),
            }
            let w = s.get_mut();
            w.write_all(raw).await.map_err(|e| crate::error::from_io(&e))?;
            w.write_all(b"\r\n").await.map_err(|e| crate::error::from_io(&e))?;
            w.flush().await.map_err(|e| crate::error::from_io(&e))?;
            Ok(collect(s, &id).await?.appenduid)
        })
        .await;
        self.note(&r);
        r
    }

    pub async fn noop(&mut self) -> Result<()> {
        let t = self.timeouts.command;
        let r = within(t, "NOOP", async { self.raw("NOOP").await.map(|_| ()) }).await;
        self.note(&r);
        r
    }

    /// Kibarca kapat (LOGOUT); hata yok sayılır.
    pub async fn logout(mut self) {
        if let Some(mut s) = self.session.take() {
            let _ = tokio::time::timeout(Duration::from_secs(5), s.logout()).await;
        }
    }

    /// Gözcü için klasörü seçer (IDLE'dan önce; bkz. watch.rs).
    pub(crate) async fn select_for_watch(&mut self, path: &str) -> Result<()> {
        let r = within(self.timeouts.command, "IDLE seçimi", self.ensure_selected(path)).await;
        self.note(&r);
        r
    }

    /// IDLE: seçili klasörde değişiklik bildirimi bekler. `Ok(true)` = sunucu yeni veri bildirdi, `Ok(false)` = süre doldu.
    pub(crate) async fn idle_wait(&mut self, path: &str, dur: Duration) -> Result<bool> {
        let t = self.timeouts.command;
        let r = within(t, "IDLE seçimi", self.ensure_selected(path)).await;
        self.note(&r);
        r?;
        let session = self.session.take().ok_or_else(|| MailError::new(ErrorKind::Network, "bağlantı kapalı"))?;
        while session.unsolicited_responses.try_recv().is_ok() {} // önceki komutlardan kalanlar bu turun bildirimi değil
        let mut h = session.idle();
        let res = async {
            within(t, "IDLE", async { h.init().await.map_err(|e| from_imap(e, ErrorKind::Protocol)) }).await?;
            let (fut, stop) = h.wait_with_timeout(dur);
            let got = fut.await.map_err(|e| from_imap(e, ErrorKind::Network));
            drop(stop);
            got
        }
        .await;
        let res = match res {
            Ok(resp) => {
                let changed = matches!(resp, async_imap::extensions::idle::IdleResponse::NewData(_));
                match within(t, "DONE", async { h.done().await.map_err(|e| from_imap(e, ErrorKind::Network)) }).await {
                    Ok(s) => {
                        // Bazı sunucular (GreenMail) bayrak değişikliğini IDLE sürerken değil DONE yanıtıyla birlikte bildirir;
                        // kitaplık bunları bu kanala koyar. Bildirim varsa klasör değişmiştir.
                        let mut late = false;
                        while s.unsolicited_responses.try_recv().is_ok() {
                            late = true;
                        }
                        self.session = Some(s);
                        Ok(changed || late)
                    }
                    Err(e) => Err(e),
                }
            }
            Err(e) => Err(e),
        };
        if res.is_err() {
            self.broken = true;
        }
        res
    }
}

async fn collect(s: &mut Session<Conn>, id: &imap_proto::RequestId) -> Result<Reply> {
    let mut reply = Reply::default();
    loop {
        let Some(r) = s.read_response().await.map_err(|e| crate::error::from_io(&e))? else {
            return Err(MailError::new(ErrorKind::Network, "bağlantı koptu"));
        };
        match r.parsed() {
            Response::Done { tag, status, outcome } if tag == id => {
                note_code(&outcome.code, &mut reply);
                return match status {
                    Status::Ok => Ok(reply),
                    _ => Err(MailError::from_server_text(outcome.information.as_deref().unwrap_or("sunucu komutu reddetti"), ErrorKind::Protocol)),
                };
            }
            Response::Fetch(_, attrs) => reply.fetches.push(fetch_data(attrs)),
            Response::MailboxData(MailboxDatum::Search(v)) => reply.search.extend(v),
            Response::Data { status: Status::Bye, outcome } => {
                return Err(MailError::from_server_text(outcome.information.as_deref().unwrap_or("BYE"), ErrorKind::Network))
            }
            Response::Data { outcome, .. } => note_code(&outcome.code, &mut reply),
            _ => {}
        }
    }
}

/// Content-Transfer-Encoding çözümü (mail-parser'ın çözücüsüyle: sahte bir MIME parçası üzerinden).
fn decode_transfer(data: &[u8], encoding: Option<&str>) -> Vec<u8> {
    let enc = encoding.unwrap_or("7bit").to_ascii_lowercase();
    if enc != "base64" && enc != "quoted-printable" {
        return data.to_vec();
    }
    let mut msg = format!("Content-Type: application/octet-stream\r\nContent-Transfer-Encoding: {enc}\r\n\r\n").into_bytes();
    msg.extend_from_slice(data);
    mail_parser::MessageParser::default().parse(&msg[..]).map(|m| m.root_part().decoded().into_owned()).unwrap_or_default()
}

/// Bağlantı sınaması sonucu (Node `testConnection`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TestResult {
    pub imap: std::result::Result<(), MailError>,
    pub smtp: std::result::Result<(), MailError>,
    pub is_gmail: bool,
}

impl TestResult {
    pub fn ok(&self) -> bool {
        self.imap.is_ok() && self.smtp.is_ok()
    }
}

/// IMAP'e bağlanıp çıkar, SMTP'de kimlik doğrular. Posta gönderilmez.
pub async fn test_connection(cfg: &AccountConfig) -> TestResult {
    let (imap, is_gmail) = match ImapClient::connect(cfg).await {
        Ok(c) => {
            let g = c.is_gmail();
            c.logout().await;
            (Ok(()), g)
        }
        Err(e) => (Err(e), false),
    };
    TestResult { imap, smtp: crate::smtp::verify(cfg).await, is_gmail }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uid_sets() {
        assert_eq!(uid_set(&[7, 1, 2, 3, 3, 9, 10]), "1:3,7,9:10");
        assert_eq!(uid_set(&[5]), "5");
        assert_eq!(uid_set(&[]), "");
    }

    #[test]
    fn quoting() {
        assert_eq!(quote_mailbox("[Gmail]/Tüm Postalar").unwrap(), "\"[Gmail]/T&APw-m Postalar\"");
        assert_eq!(quote_mailbox("a\"b\\c").unwrap(), "\"a\\\"b\\\\c\"");
        assert!(quote_mailbox("x\r\nA1 DELETE INBOX").is_err());
        assert!(flag_list(&["\\Seen"]).is_ok());
        assert!(flag_list(&["\\Seen) {5}"]).is_err());
    }

    #[test]
    fn gmail_transfer_rules() {
        use Role::*;
        assert_eq!(transfer_for(true, Some(Archive), Some(Inbox)), Transfer::Copy, "geri al: Gelen Kutusu etiketi eklenir");
        assert_eq!(transfer_for(true, Some(Archive), Some(Trash)), Transfer::Move);
        assert_eq!(transfer_for(true, Some(Archive), Some(Spam)), Transfer::Move);
        assert_eq!(transfer_for(true, Some(Inbox), Some(Archive)), Transfer::Move, "arşivle: Gelen Kutusu'ndan çıkar");
        assert_eq!(transfer_for(false, Some(Archive), Some(Inbox)), Transfer::Move);
    }

    #[test]
    fn xoauth2_format() {
        assert_eq!(xoauth2_string("ben@example.com", "ya29.x"), "user=ben@example.com\x01auth=Bearer ya29.x\x01\x01");
        let mut a = XOAuth2 { payload: Some("p".into()) };
        assert_eq!(a.process(b""), b"p");
        assert_eq!(a.process(b"{\"status\":\"400\"}"), b"", "hata ayrıntısına boş yanıt");
    }

    #[test]
    fn transfer_decoding() {
        assert_eq!(decode_transfer(b"bWVyaGFiYQ==\r\n", Some("base64")), b"merhaba");
        assert_eq!(decode_transfer(b"g=C3=BCn", Some("quoted-printable")), "gün".as_bytes());
        assert_eq!(decode_transfer(b"ham", None), b"ham");
    }

    #[allow(dead_code)]
    fn futures_are_send(c: &mut ImapClient, cfg: &AccountConfig) {
        fn send<T: Send>(_: T) {}
        send(ImapClient::connect(cfg));
        send(c.sync_folder("INBOX", &LocalFolder::default(), 10));
        send(c.fetch_messages("INBOX", &[1], 0));
        send(c.fetch_part("INBOX", 1, "2", |_| {}));
        send(c.append("Sent", b"x", &[]));
        send(test_connection(cfg));
    }
}
