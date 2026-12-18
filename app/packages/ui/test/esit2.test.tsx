// Codex Astra bulguları: Ekler süzgeç yarışı, Ekler'den açılan konuşmanın gezinme kimlikleri, Yazma: hatırlatma kaydı, hazır yanıt yeniden deneme, sabit ön ayarlar.
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ToolList } from '../src/screens/Tools';
import { Compose } from '../src/screens/Compose';
import { snoozeTimes } from '../src/screens/Mobile';
import { setLang, t } from '../src/i18n';

beforeAll(() => { setLang('tr'); });
afterEach(() => { jest.useRealTimers(); });

const file = (id: number, thread_id: number, filename: string) => ({ id, thread_id, filename, type: 'pdf', size: 1, date: 1, from: { name: 'A', email: 'a@example.com' }, message_id: id });
const wait = () => { let ok!: (v: any) => void; const p = new Promise((r) => { ok = r; }); return { p, ok }; };

describe('Ekler süzgeci', () => {
  it('eski isteğin yanıtı yeni süzgecin satırlarını ve imlecini ezmez; konuşma kimlikleri bildirilir', async () => {
    const slow = wait();
    const request = jest.fn(async (_m: string, path: string) => {
      if (path.includes('type=pdf')) return { attachments: [file(2, 20, 'yeni.pdf')], next_cursor: null };
      await slow.p;
      return { attachments: [file(1, 10, 'eski.txt'), file(3, 10, 'eski2.txt')], next_cursor: 'eski-imlec' };
    });
    const onThreads = jest.fn();
    render(<ToolList client={{ request } as any} box="files" phone notify={jest.fn()} onOpen={jest.fn()} onThreads={onThreads} />);
    fireEvent.click(screen.getByRole('tab', { name: t('files.t.pdf') }));
    await screen.findByText('yeni.pdf');
    await act(async () => { slow.ok(null); await slow.p; });
    expect(screen.queryByText('eski.txt')).toBeNull();
    expect(screen.getByText('yeni.pdf')).toBeTruthy();
    expect(screen.queryByText(t('loading'))).toBeNull();   // eski imleç yazılsaydı "Yükleniyor" kalırdı
    expect(onThreads).toHaveBeenLastCalledWith([20]);
  });
});

describe('Yazma', () => {
  const accounts = [{ id: 1, email: 'deniz@example.com' }];
  it('yalnız hatırlatma değişince de otomatik kayıt çalışır', async () => {
    const saveDraft = jest.fn(async () => ({ id: 4 }));
    const client = { request: async () => ({ templates: [] }), saveDraft } as any;
    render(<Compose client={client} req={{ mode: 'new' }} accounts={accounts} onClose={jest.fn()} onSent={jest.fn()} notify={jest.fn()} />);
    fireEvent.change(screen.getByLabelText(t('compose.to')), { target: { value: 'elif@example.net' } });
    await waitFor(() => expect(saveDraft).toHaveBeenCalledTimes(1), { timeout: 4000 });
    fireEvent.click(screen.getByRole('button', { name: t('send.opts') }));
    fireEvent.click(screen.getByRole('button', { name: t('remind.n', { n: 3 }) }));
    await waitFor(() => expect(saveDraft).toHaveBeenCalledTimes(2), { timeout: 4000 });
    expect((saveDraft.mock.calls[1] as any)[0]).toMatchObject({ remind_days: 3 });
  });
  it('hazır yanıt isteği düşerse boş liste saklanmaz; yeniden denenince gelir', async () => {
    let n = 0;
    const request = jest.fn(async () => { if (n++ === 0) throw new Error('ağ'); return { templates: [{ id: 1, name: 'Teşekkür', subject: '', text: 'x' }] }; });
    render(<Compose client={{ request, saveDraft: jest.fn() } as any} req={{ mode: 'new' }} accounts={accounts} onClose={jest.fn()} onSent={jest.fn()} notify={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: t('send.opts') }));
    fireEvent.click(await screen.findByRole('button', { name: t('retry') }));
    expect(await screen.findByRole('button', { name: 'Teşekkür' })).toBeTruthy();
  });
  it('erteleme ön ayarları açılışta sabitlenir: 17:00 geçince seçilen "3 saat sonra" kaybolmaz', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 7, 16, 59) });   // Pazartesi
    render(<Compose client={{ request: async () => ({ templates: [] }), saveDraft: jest.fn() } as any} req={{ mode: 'new' }} accounts={accounts} onClose={jest.fn()} onSent={jest.fn()} notify={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: t('send.opts') }));
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('time.tonight')) }));
    jest.setSystemTime(new Date(2026, 11, 7, 17, 5));
    fireEvent.click(screen.getByRole('button', { name: t('remind.n', { n: 3 }) }));   // yeniden çizim
    expect(screen.getByRole('button', { name: new RegExp(t('time.tonight')) })).toBeTruthy();
    expect(screen.queryByRole('button', { name: new RegExp(t('time.in3h')) })).toBeNull();
  });
});

describe('snoozeTimes pazar', () => {
  it('Pazar: "yarın" ile "haftaya" aynı ana düşmez', () => {
    const ats = snoozeTimes(new Date(2026, 11, 13, 10)).map((x) => x.at);
    expect(new Set(ats).size).toBe(ats.length);
  });
});
