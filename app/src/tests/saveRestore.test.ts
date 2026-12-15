import { afterEach, describe, expect, it, vi } from 'vitest';

// Salva subito dopo l'avvio: la foto dell'ultima sessione torna dall'archivio del browser con un
// attimo di ritardo, e il file salvato deve contenerla lo stesso.
const written: Blob[] = [];
vi.mock('../export/files', async orig => ({
  ...(await orig<typeof import('../export/files')>()),
  pickSaveTarget: async () => ({ write: async (b: Blob) => { written.push(b); } }),
}));

function fakeIndexedDB(files: Record<string, string>, delayMs: number) {
  return {
    open() {
      const open: Record<string, unknown> = {};
      const db = {
        close() {},
        transaction: () => ({
          objectStore: () => ({
            get(key: string) {
              const req: Record<string, unknown> = {};
              setTimeout(() => { req.result = files[key]; (req.onsuccess as () => void)?.(); }, delayMs);
              return req;
            },
          }),
        }),
      };
      setTimeout(() => { open.result = db; (open.onsuccess as () => void)?.(); }, 0);
      return open;
    },
  };
}

afterEach(() => { vi.unstubAllGlobals(); written.length = 0; });

describe('salvataggio subito dopo l\'avvio', () => {
  it('aspetta la foto che torna dall\'archivio e la scrive nel file', async () => {
    const { DEFAULT_PHOTO_ALIGN } = await import('../store');
    const { projectFileOf, restoreAutosave, saveProject } = await import('../project');
    const { store } = await import('../store');
    const photo = { id: 'p1', fileName: 'salotto.jpg', data: '', width: 1600, height: 1200, show: true, opacity: 0.6, align: DEFAULT_PHOTO_ALIGN };
    const saved = JSON.stringify(projectFileOf({ ...store.getState(), photo }));
    vi.stubGlobal('localStorage', { getItem: () => saved, setItem() {} });
    vi.stubGlobal('indexedDB', fakeIndexedDB({ 'photo:p1': 'data:image/jpeg;base64,AAAA' }, 30));

    restoreAutosave();
    expect(store.getState().photo?.data).toBe('');
    expect(await saveProject()).toBe(true);
    const file = JSON.parse(await written[0].text());
    expect(file.data.photo.data).toBe('data:image/jpeg;base64,AAAA');
  });
});
