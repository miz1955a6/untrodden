// 区間の吹き出しの中身(道の名前、長さ、初めて歩いた日)。名前は OSM の文字なので textContent で入れる
import type { UntroddenDB } from '../../infra/db/db';

const ymd = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
};

export async function segmentInfo(db: UntroddenDB, id: string): Promise<HTMLElement | null> {
  const [seg, prog] = await Promise.all([db.segments.get(id), db.segmentProgress.get(id)]);
  if (!seg) return null;
  const box = document.createElement('div');
  const name = document.createElement('strong');
  name.textContent = seg.name ?? '名前のない道';
  const detail = document.createElement('div');
  const length = `${Math.round(seg.lengthM)}m`;
  detail.textContent =
    prog?.walked && prog.firstWalkedAt
      ? `${length}・初めて歩いた日 ${ymd(prog.firstWalkedAt)}`
      : `${length}・未踏`;
  box.append(name, detail);
  return box;
}
