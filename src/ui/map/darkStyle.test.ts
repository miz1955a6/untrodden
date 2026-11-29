import type { StyleSpecification } from 'maplibre-gl';
import { describe, expect, it } from 'vitest';
import { darkenColor, darkStyle, parseColor } from './darkStyle';

describe('暗い画面の背景地図', () => {
  it('いろいろな書き方の色を読む', () => {
    expect(parseColor('#fff')).toEqual([0, 0, 1, 1]);
    expect(parseColor('#00000080')![3]).toBeCloseTo(0.5, 2);
    expect(parseColor('rgb(255, 0, 0)')).toEqual([0, 1, 0.5, 1]);
    expect(parseColor('rgba(0,0,255,0.5)')).toEqual([240, 1, 0.5, 0.5]);
    expect(parseColor('hsl(120, 50%, 25%)')).toEqual([120, 0.5, 0.25, 1]);
    expect(parseColor('hsla(10,20%,30%,0.4)')).toEqual([10, 0.2, 0.3, 0.4]);
    expect(parseColor('#12')).toBeNull();
    expect(parseColor('rgb(x,y,z)')).toBeNull();
    expect(parseColor('step')).toBeNull();
  });

  it('白は暗く、黒は明るくなり、色でない文字列はそのまま', () => {
    expect(darkenColor('#ffffff')).toBe('hsla(0, 0%, 7%, 1)');
    expect(darkenColor('#000')).toBe('hsla(0, 0%, 82%, 1)');
    expect(darkenColor('interpolate')).toBe('interpolate');
  });

  it('paint の色だけを、式の中まで入れ替える', () => {
    const style = {
      version: 8,
      sources: {},
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#fff' } },
        {
          id: 'road',
          type: 'line',
          source: 's',
          paint: {
            'line-color': ['interpolate', ['linear'], ['zoom'], 5, '#fff', 10, '#000'],
            'line-width': 2,
          },
        },
        { id: 'plain', type: 'fill', source: 's' },
      ],
    } as unknown as StyleSpecification;
    const out = darkStyle(style).layers as unknown as { paint?: Record<string, unknown> }[];
    expect(out[0]!.paint!['background-color']).toBe('hsla(0, 0%, 7%, 1)');
    expect(out[1]!.paint!['line-color']).toEqual([
      'interpolate',
      ['linear'],
      ['zoom'],
      5,
      'hsla(0, 0%, 7%, 1)',
      10,
      'hsla(0, 0%, 82%, 1)',
    ]);
    expect(out[1]!.paint!['line-width']).toBe(2);
    expect(out[2]!.paint).toBeUndefined();
  });
});
