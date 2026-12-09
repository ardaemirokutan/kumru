// Panoya kopyalama (doğrulama kodu). iOS/Android/Windows/macOS'ta @react-native-clipboard/clipboard çalışır.
import Clipboard from '@react-native-clipboard/clipboard';

export async function copyText(s: string): Promise<boolean> {
  try { Clipboard.setString(s); return true; } catch { return false; }
}
