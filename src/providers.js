// Server settings from arastirma/C-teknik.md (provider pages, 2026-12-07).
// security: 'tls' (implicit TLS), 'starttls', 'none' (only allowed for loopback hosts).
export const PROVIDERS = [
  {
    id: 'gmail', name: 'Gmail', oauth: 'google', // OAuth isteğe bağlı; varsayılan yol uygulama şifresi
    imap: { host: 'imap.gmail.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.gmail.com', port: 465, security: 'tls' },
    help_url: 'https://support.google.com/accounts/answer/185833',
    help: {
      tr: ['Google hesabında 2 adımlı doğrulamayı açın.', 'myaccount.google.com/apppasswords sayfasında "Uygulama şifresi" oluşturun.', 'Çıkan 16 harfli şifreyi buraya yapıştırın.', 'Not: Workspace/Gelişmiş Koruma hesaplarında bu seçenek görünmeyebilir.'],
      en: ['Turn on 2-Step Verification for your Google account.', 'Create an "App password" at myaccount.google.com/apppasswords.', 'Paste the 16-letter password here.', 'Note: Workspace / Advanced Protection accounts may not offer this option.'],
    },
  },
  // Microsoft şifreyle IMAP'i kapattı: yalnız OAuth (cihaz kodu akışı, bkz. oauth.js). Sunucular: Microsoft destek / Exchange Online belgesi (2026-12-08).
  {
    id: 'outlook', name: 'Outlook.com / Hotmail / Live', oauth: 'microsoft', oauth_only: true,
    imap: { host: 'outlook.office365.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp-mail.outlook.com', port: 587, security: 'starttls' },
    help_url: 'https://support.microsoft.com/en-us/office/pop-imap-and-smtp-settings-for-outlook-com-d088b986-291d-42b8-9564-9c414e2aa040',
    help: {
      tr: ['Outlook.com\'da Ayarlar > Posta > İletme ve IMAP bölümünde "Cihazların ve uygulamaların IMAP kullanmasına izin ver"i açın (varsayılan kapalıdır).', '"Microsoft ile giriş yap"a basın, çıkan kodu Microsoft\'un sayfasına girin ve izni onaylayın.'],
      en: ['In Outlook.com open Settings > Mail > Forwarding and IMAP and turn on "Let devices and apps use IMAP" (off by default).', 'Press "Sign in with Microsoft", enter the code on Microsoft\'s page and approve access.'],
    },
  },
  {
    id: 'microsoft365', name: 'Microsoft 365 (iş / okul)', oauth: 'microsoft', oauth_only: true,
    imap: { host: 'outlook.office365.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.office365.com', port: 587, security: 'starttls' },
    help_url: 'https://learn.microsoft.com/en-us/exchange/clients-and-mobile-in-exchange-online/pop3-and-imap4/pop3-and-imap4',
    help: {
      tr: ['"Microsoft ile giriş yap"a basın, çıkan kodu Microsoft\'un sayfasına girin ve izni onaylayın.', 'Kurumunuz IMAP\'i, SMTP AUTH\'u ya da doğrulanmamış uygulamalara izni kapatmış olabilir; giriş reddedilirse yöneticinize danışın.'],
      en: ['Press "Sign in with Microsoft", enter the code on Microsoft\'s page and approve access.', 'Your organization may have disabled IMAP, SMTP AUTH or consent for unverified apps; ask your administrator if sign-in is refused.'],
    },
  },
  {
    id: 'icloud', name: 'iCloud',
    imap: { host: 'imap.mail.me.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.mail.me.com', port: 587, security: 'starttls' },
    help_url: 'https://support.apple.com/en-us/102525',
    help: {
      tr: ['account.apple.com adresinde oturum açın.', '"Uygulamaya özel parolalar" bölümünden yeni parola oluşturun.', 'Parolayı buraya yapıştırın. Kullanıcı adı @icloud.com adresinizdir.'],
      en: ['Sign in at account.apple.com.', 'Create a new password under "App-Specific Passwords".', 'Paste it here. The user name is your @icloud.com address.'],
    },
  },
  {
    id: 'fastmail', name: 'Fastmail',
    imap: { host: 'imap.fastmail.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.fastmail.com', port: 465, security: 'tls' },
    help_url: 'https://www.fastmail.help/hc/en-us/articles/1500000278342-Server-names-and-ports',
    help: {
      tr: ['Ayarlar > Gizlilik ve Güvenlik > Uygulama parolaları.', '"IMAP/SMTP" erişimli yeni parola oluşturun ve buraya yapıştırın (ana parola çalışmaz).'],
      en: ['Settings > Privacy & Security > App passwords.', 'Create a new password with IMAP/SMTP access and paste it here (your main password will not work).'],
    },
  },
  {
    id: 'yahoo', name: 'Yahoo',
    imap: { host: 'imap.mail.yahoo.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.mail.yahoo.com', port: 465, security: 'tls' },
    help_url: 'https://help.yahoo.com/kb/SLN15241.html',
    help: {
      tr: ['Hesap Güvenliği sayfasında "Uygulama şifresi oluştur"u seçin.', 'Şifreyi buraya yapıştırın. Bazı hesaplarda bu seçenek kapalı olabilir.'],
      en: ['On the Account Security page choose "Generate app password".', 'Paste it here. Some accounts may not offer this option.'],
    },
  },
  {
    id: 'other', name: 'Diğer / Other', imap: null, smtp: null, help_url: null,
    help: { tr: ['Sağlayıcınızın IMAP ve SMTP sunucu adlarını ve portlarını girin.'], en: ['Enter your provider\'s IMAP and SMTP server names and ports.'] },
  },
];

export const UNSUPPORTED = {
  tr: 'Outlook.com ve Microsoft 365 yalnız "Microsoft ile giriş" (OAuth) ile eklenir; bunun için Ayarlar\'da bir Microsoft istemci kimliği kayıtlı olmalıdır.',
  en: 'Outlook.com and Microsoft 365 can only be added with "Sign in with Microsoft" (OAuth); this needs a Microsoft client ID saved in Settings.',
};

// İstemci kimliği girilmemişken sihirbazın göstereceği "ne yapmalı" adımları (GET /api/oauth/status -> setup).
export const OAUTH_SETUP = {
  microsoft: {
    url: 'https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app',
    tr: ['entra.microsoft.com > Uygulama kayıtları > Yeni kayıt. Hesap türü: "Herhangi bir kuruluş dizinindeki hesaplar ve kişisel Microsoft hesapları".', 'Yönlendirme adresi gerekmez. Kimlik doğrulama > Gelişmiş ayarlar > "Genel istemci akışlarına izin ver": Evet.', 'Genel bakış sayfasındaki "Uygulama (istemci) kimliği"ni Kumru Ayarlar > OAuth bölümüne yapıştırın.'],
    en: ['entra.microsoft.com > App registrations > New registration. Account type: "Accounts in any organizational directory and personal Microsoft accounts".', 'No redirect URI is needed. Authentication > Advanced settings > "Allow public client flows": Yes.', 'Paste the "Application (client) ID" from the Overview page into Kumru Settings > OAuth.'],
  },
  google: {
    url: 'https://developers.google.com/identity/protocols/oauth2/native-app',
    tr: ['console.cloud.google.com\'da proje açın, Gmail API\'yi etkinleştirin, OAuth izin ekranını kurun ve "https://mail.google.com/" kapsamını ekleyin.', 'Hedef kitle > "Uygulamayı yayınla" (Test durumunda kalırsa giriş 7 günde bir düşer).', 'Kimlik bilgileri > OAuth istemci kimliği oluştur > Uygulama türü: "Masaüstü uygulaması".', 'İstemci kimliğini ve istemci sırrını Kumru Ayarlar > OAuth bölümüne yapıştırın. Google girişi yalnız Kumru bu bilgisayarda (127.0.0.1) açıkken çalışır.'],
    en: ['Create a project at console.cloud.google.com, enable the Gmail API, set up the OAuth consent screen and add the "https://mail.google.com/" scope.', 'Audience > "Publish app" (while in Testing, sign-in expires every 7 days).', 'Credentials > Create OAuth client ID > Application type: "Desktop app".', 'Paste the client ID and client secret into Kumru Settings > OAuth. Google sign-in only works while Kumru is opened on this computer (127.0.0.1).'],
  },
};

export function providerById(id) { return PROVIDERS.find((p) => p.id === id); }
