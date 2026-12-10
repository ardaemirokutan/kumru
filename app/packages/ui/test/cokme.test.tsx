// iPhone'da (gerçek Gmail) "Abonelikler" çökmesi: motor çıkış bilgisi ayrıştırılamayan göndericide `unsubscribe: null` döner
// (List-Unsubscribe köşeli parantezsiz, ya da yalnız bozuk mailto). Sınır verileri motorun gerçek yanıt biçimindendir.
// Ayrıca: ekran sınırı (Guard) bir ekranın hatasında uygulamayı ayakta tutar ve hatayı günlüğe yazar.
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ToolList, unsubQuestion } from '../src/screens/Tools';
import { fmtFull, fmtShort } from '../src/format';
import { Guard, errLog, setErrStore } from '../src/guard';
import { setLang, t } from '../src/i18n';

beforeAll(() => { setLang('tr'); });

const client = (subscriptions: any[]) => ({ request: async () => ({ subscriptions }) } as any);
const sub = (o: any) => ({ email: 'a@liste.example.com', name: 'Haber Listesi', count: 1, latest_date: 1796891574000, in_inbox: 1, unread: 1, unsubscribe: null, newsletter_rule_id: null, ...o });

describe('Abonelikler: gerçek motor yanıtının sınır verileri', () => {
  it('unsubscribe: null, boş ad, yalnız mailto, tek tık, geçersiz tarih, uzun/emoji/Türkçe ad çökertmez', async () => {
    render(<ToolList client={client([
      sub({}),                                                           // köşeli parantezsiz başlık -> null (node motorunda doğrulandı)
      sub({ email: 'b@liste.example.org', name: '', unsubscribe: { message_id: 2, one_click: false, url: null, mailto: { to: 'cik@liste.example.org', subject: 'unsub', body: '' } } }),
      sub({ email: 'c@liste.example.net', name: 'Çok Uzun İsimli Şirket Bülteni '.repeat(8) + '📬', unsubscribe: { message_id: 3, one_click: true, url: 'https://liste.example.net/c', mailto: null } }),
      sub({ email: 'd@liste.example.net', name: null, latest_date: null, count: 0, in_inbox: 0, unread: 0, unsubscribe: { message_id: 4, one_click: false, url: 'http://liste.example.net/c', mailto: null } }),
    ])} box="subs" phone notify={jest.fn()} onOpen={jest.fn()} />);
    await screen.findByText('Haber Listesi');
    expect(screen.getByText('b@liste.example.org')).toBeTruthy();
    expect(screen.getByText('d@liste.example.net')).toBeTruthy();
    // Çıkış bilgisi olmayan göndericide "Çık" düğmesi yok; arşivle duruyor.
    expect(screen.queryByRole('button', { name: t('subs.leave.h', { who: 'Haber Listesi' }) })).toBeNull();
    expect(screen.getAllByRole('button', { name: t('subs.archive.h', { n: 1 }) }).length).toBeGreaterThan(0);
  });
  it('unsubQuestion null alır; tarih biçimleyiciler geçersiz değerde boş döner', () => {
    expect(unsubQuestion(null, 'A')).toBeNull();
    for (const v of [null, undefined, NaN, 'x'] as any[]) { expect(fmtShort(v)).toBe(''); expect(fmtFull(v)).toBe(''); }
  });
});

function Boom(): React.ReactElement { throw new Error('deneme hatası'); }

describe('ekran sınırı', () => {
  beforeEach(() => { jest.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { (console.error as jest.Mock).mockRestore(); });

  it('hata atan ekran yerine yedek ekran; çevresi ayakta; Geri çalışır; günlüğe yazılır ve depoya kalıcı', () => {
    const kv: Record<string, string> = {};
    setErrStore({ get: (k) => kv[k] ?? null, set: (k, v) => { kv[k] = v; } });
    const back = jest.fn();
    render(<div><span>Kenar çubuğu</span><Guard name="subs" onBack={back}><Boom /></Guard></div>);
    expect(screen.getByText('Kenar çubuğu')).toBeTruthy();
    expect(screen.getByText(t('guard.title'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t('back') }));
    expect(back).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: t('guard.copy') })).toBeTruthy();
    const last = errLog()[0];
    expect([last.where, last.message]).toEqual(['subs', 'Error: deneme hatası']);
    expect(last.stack).toMatch(/Boom/);
    expect(JSON.parse(kv['kumru.hatalar'])[0].message).toBe('Error: deneme hatası');
  });
  it('günlük en çok 20 kayıt tutar (en yeni önce)', () => {
    for (let i = 0; i < 25; i++) render(<Guard name={`e${i}`}><Boom /></Guard>);
    const log = errLog();
    expect(log.length).toBe(20);
    expect(log[0].where).toBe('e24');
  });
});
