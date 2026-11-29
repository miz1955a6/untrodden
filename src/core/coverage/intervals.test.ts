import { describe, expect, it } from 'vitest';
import { mergeIntervals, totalLength } from './intervals';

describe('mergeIntervals', () => {
  it('重なる範囲をまとめる', () => {
    expect(mergeIntervals([[0, 10], [5, 20]])).toEqual([[0, 20]]);
  });
  it('接する範囲をまとめる', () => {
    expect(mergeIntervals([[10, 20], [0, 10]])).toEqual([[0, 20]]);
  });
  it('離れた範囲は分けたまま、開始の昇順に並べる', () => {
    expect(mergeIntervals([[30, 40], [0, 10]])).toEqual([[0, 10], [30, 40]]);
  });
  it('内側に含まれる範囲は消える', () => {
    expect(mergeIntervals([[0, 50], [10, 20]])).toEqual([[0, 50]]);
  });
  it('長さ 0 の範囲は捨てる', () => {
    expect(mergeIntervals([[5, 5]])).toEqual([]);
  });
  it('入力を書き換えない', () => {
    const input: [number, number][] = [[0, 10], [5, 20]];
    mergeIntervals(input);
    expect(input).toEqual([[0, 10], [5, 20]]);
  });
});

describe('totalLength', () => {
  it('合併済みの範囲の長さを合計する', () => {
    expect(totalLength([[0, 10], [30, 45]])).toBe(25);
  });
});
