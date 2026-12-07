// Server settings from arastirma/C-teknik.md (provider pages, 2026-12-07).
// security: 'tls' (implicit TLS), 'starttls', 'none' (only allowed for loopback hosts).
export const PROVIDERS = [
  {
    id: 'gmail', name: 'Gmail',
    imap: { host: 'imap.gmail.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.gmail.com', port: 465, security: 'tls' },
    help_url: 'https://support.google.com/accounts/answer/185833',
    help: {
      tr: ['Google hesabında 2 adımlı doğrulamayı açın.', 'myaccount.google.com/apppasswords sayfasında "Uygulama şifresi" oluşturun.', 'Çıkan 16 harfli şifreyi buraya yapıştırın.', 'Not: Workspace/Gelişmiş Koruma hesaplarında bu seçenek görünmeyebilir.'],
      en: ['Turn on 2-Step Verification for your Google account.', 'Create an "App password" at myaccount.google.com/apppasswords.', 'Paste the 16-letter password here.', 'Note: Workspace / Advanced Protection accounts may not offer this option.'],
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
  tr: 'Outlook.com ve Microsoft 365 yalnız OAuth ile giriş kabul ediyor; Kumru v0.1 bunları henüz desteklemiyor.',
  en: 'Outlook.com and Microsoft 365 only accept OAuth sign-in; Kumru v0.1 does not support them yet.',
};

export function providerById(id) { return PROVIDERS.find((p) => p.id === id); }
