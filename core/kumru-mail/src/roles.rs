//! Klasör rolleri: önce sunucunun SPECIAL-USE bayrağı (RFC 6154), ada göre tahmin yalnız boş kalan roller için.
//! Node `listFolders` (src/imap.js) ile aynı kurallar.

/// Kumru'nun bildiği klasör rolleri (veritabanında `folders.role`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Role {
    Inbox,
    Sent,
    Drafts,
    Trash,
    Spam,
    Archive,
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Role::Inbox => "inbox",
            Role::Sent => "sent",
            Role::Drafts => "drafts",
            Role::Trash => "trash",
            Role::Spam => "spam",
            Role::Archive => "archive",
        }
    }

    pub fn parse(s: &str) -> Option<Role> {
        [Role::Inbox, Role::Sent, Role::Drafts, Role::Trash, Role::Spam, Role::Archive].into_iter().find(|r| r.as_str() == s)
    }
}

/// Sunucudaki bir klasör.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Folder {
    /// Tam yol, UTF-8 (sunucuya giderken değiştirilmiş UTF-7'ye çevrilir).
    pub path: String,
    /// Görünen ad: yolun son parçası.
    pub name: String,
    pub delimiter: Option<String>,
    /// Sunucunun verdiği SPECIAL-USE bayrağı (`\Sent`, `\All` ...), varsa.
    pub special_use: Option<String>,
    pub role: Option<Role>,
    /// Eşitlenmeli mi: Gmail'de rolsüz klasörler (etiketler) Tüm Postalar'ın kopyası olduğu için eşitlenmez.
    pub synced: bool,
}

/// LIST yanıtından gelen ham girdi (\Noselect olanlar önceden ayıklanır).
#[derive(Debug, Clone)]
pub(crate) struct ListEntry {
    pub path: String,
    pub delimiter: Option<String>,
    pub special_use: Option<String>,
}

fn role_by_flag(flag: &str) -> Option<Role> {
    match flag.to_ascii_lowercase().as_str() {
        "\\inbox" => Some(Role::Inbox),
        "\\sent" => Some(Role::Sent),
        "\\drafts" => Some(Role::Drafts),
        "\\trash" => Some(Role::Trash),
        "\\junk" => Some(Role::Spam),
        "\\archive" | "\\all" => Some(Role::Archive),
        _ => None,
    }
}

fn role_by_name(name: &str) -> Option<Role> {
    let n = name.trim().to_lowercase();
    let is = |names: &[&str]| names.contains(&n.as_str());
    if is(&["sent", "sent items", "sent messages", "sent mail", "gönderilmiş öğeler", "gönderilenler"]) {
        Some(Role::Sent)
    } else if is(&["draft", "drafts", "taslaklar"]) {
        Some(Role::Drafts)
    } else if is(&["trash", "deleted items", "deleted messages", "bin", "çöp kutusu"]) {
        Some(Role::Trash)
    } else if is(&["junk", "spam", "junk email", "junk e-mail", "bulk mail"]) {
        Some(Role::Spam)
    } else if is(&["archive", "archives", "arşiv"]) {
        Some(Role::Archive)
    } else {
        None
    }
}

/// Rol atar. `gmail`: CAPABILITY'de X-GM-EXT-1 var mı.
pub(crate) fn assign_roles(entries: Vec<ListEntry>, gmail: bool) -> Vec<Folder> {
    let mut items: Vec<(ListEntry, Option<Role>)> = entries
        .into_iter()
        .map(|e| {
            let r = if e.path.eq_ignore_ascii_case("INBOX") { Some(Role::Inbox) } else { e.special_use.as_deref().and_then(role_by_flag) };
            (e, r)
        })
        .collect();
    // Hem \Archive hem \All varsa (Gmail dışı) gerçek arşiv klasörü önce gelir (sıralama kararlı).
    items.sort_by_key(|(e, _)| !e.special_use.as_deref().is_some_and(|f| f.eq_ignore_ascii_case("\\Archive")));
    let mut taken = Vec::new();
    for (_, r) in items.iter_mut() {
        match *r {
            Some(x) if taken.contains(&x) => *r = None,
            Some(x) => taken.push(x),
            None => {}
        }
    }
    for (e, r) in items.iter_mut() {
        if r.is_some() || e.special_use.is_some() {
            continue;
        }
        let name = leaf_name(&e.path, e.delimiter.as_deref());
        if let Some(x) = role_by_name(name).filter(|x| !taken.contains(x)) {
            *r = Some(x);
            taken.push(x);
        }
    }
    items
        .into_iter()
        .map(|(e, role)| Folder {
            name: leaf_name(&e.path, e.delimiter.as_deref()).to_string(),
            synced: !(gmail && role.is_none()),
            path: e.path,
            delimiter: e.delimiter,
            special_use: e.special_use,
            role,
        })
        .collect()
}

fn leaf_name<'a>(path: &'a str, delim: Option<&str>) -> &'a str {
    match delim.filter(|d| !d.is_empty()) {
        Some(d) => path.rsplit(d).next().unwrap_or(path),
        None => path,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn e(path: &str, flag: Option<&str>) -> ListEntry {
        ListEntry { path: path.into(), delimiter: Some("/".into()), special_use: flag.map(str::to_string) }
    }
    fn role(fs: &[Folder], p: &str) -> Option<Role> {
        fs.iter().find(|f| f.path == p).unwrap().role
    }

    #[test]
    fn gmail_localized() {
        // Gmail Türkçe hesap: adlar yerelleştirilmiş, bayraklar doğru (Node gmail.test.js ile aynı senaryo).
        let fs = assign_roles(
            vec![
                e("INBOX", None),
                e("[Gmail]/Tüm Postalar", Some("\\All")),
                e("[Gmail]/Gönderilmiş Postalar", Some("\\Sent")),
                e("[Gmail]/Çöp Kutusu", Some("\\Trash")),
                e("[Gmail]/Spam", Some("\\Junk")),
                e("[Gmail]/Taslaklar", Some("\\Drafts")),
                e("[Gmail]/Yıldızlı", Some("\\Flagged")),
                e("[Gmail]/Önemli", Some("\\Important")),
                e("İş", None),
            ],
            true,
        );
        assert_eq!(role(&fs, "INBOX"), Some(Role::Inbox));
        assert_eq!(role(&fs, "[Gmail]/Tüm Postalar"), Some(Role::Archive));
        assert_eq!(role(&fs, "[Gmail]/Gönderilmiş Postalar"), Some(Role::Sent));
        assert_eq!(role(&fs, "[Gmail]/Çöp Kutusu"), Some(Role::Trash));
        assert_eq!(role(&fs, "[Gmail]/Spam"), Some(Role::Spam));
        assert_eq!(role(&fs, "[Gmail]/Taslaklar"), Some(Role::Drafts));
        for p in ["[Gmail]/Yıldızlı", "[Gmail]/Önemli", "İş"] {
            let f = fs.iter().find(|f| f.path == p).unwrap();
            assert_eq!((f.role, f.synced), (None, false), "{p}");
        }
        assert_eq!(fs.iter().find(|f| f.path == "[Gmail]/Tüm Postalar").unwrap().name, "Tüm Postalar");
    }

    #[test]
    fn flag_beats_name_and_archive_beats_all() {
        let fs = assign_roles(
            vec![
                e("INBOX", None),
                e("Sent", None),
                e("Giden", Some("\\Sent")),
                e("Hepsi", Some("\\All")),
                e("Dosya", Some("\\Archive")),
                e("Taslaklar", None),
                e("Deleted Messages", None),
            ],
            false,
        );
        assert_eq!(role(&fs, "Giden"), Some(Role::Sent));
        assert_eq!(role(&fs, "Sent"), None, "adı Sent ama bayraklı Gönderilenler var");
        assert_eq!(role(&fs, "Dosya"), Some(Role::Archive));
        assert_eq!(role(&fs, "Hepsi"), None);
        assert_eq!(role(&fs, "Taslaklar"), Some(Role::Drafts), "bayrak yok: Türkçe ad yedeği");
        assert_eq!(role(&fs, "Deleted Messages"), Some(Role::Trash));
        assert!(fs.iter().all(|f| f.synced), "Gmail dışında her klasör eşitlenir");
    }

    #[test]
    fn dovecot_style_paths() {
        let fs = assign_roles(
            vec![
                ListEntry { path: "INBOX".into(), delimiter: Some(".".into()), special_use: None },
                ListEntry { path: "INBOX.Sent Messages".into(), delimiter: Some(".".into()), special_use: None },
                ListEntry { path: "INBOX.ÇÖP KUTUSU".into(), delimiter: Some(".".into()), special_use: None },
            ],
            false,
        );
        assert_eq!(role(&fs, "INBOX.Sent Messages"), Some(Role::Sent));
        assert_eq!(role(&fs, "INBOX.ÇÖP KUTUSU"), Some(Role::Trash));
    }
}
