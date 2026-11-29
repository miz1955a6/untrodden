// ファイルを iPhone の共有シートで渡す。共有できない環境ではダウンロードにする
export type SaveOutcome = 'shared' | 'downloaded' | 'cancelled';

export async function saveFile(name: string, text: string, type: string): Promise<SaveOutcome> {
  const file = new File([text], name, { type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (e) {
      if ((e as { name?: string }).name === 'AbortError') return 'cancelled';
      // 共有に失敗したらダウンロードにする
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'downloaded';
}
