/** Lượt lưu đang chạy theo từng phiếu hoặc quy trình, để mở lại màn hình thì chờ lưu xong rồi mới tải. */
const running = new Map<string, Promise<unknown>>();

export function trackSave<T>(id: string, save: Promise<T>): Promise<T> {
  const done = save.catch(() => {}).finally(() => running.get(id) === done && running.delete(id));
  running.set(id, done);
  return save;
}
export const savesSettled = (id: string) => running.get(id) ?? Promise.resolve();
