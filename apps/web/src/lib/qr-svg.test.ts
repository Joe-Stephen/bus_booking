import { describe, expect, it } from 'vitest';
import { buildQrMatrix, renderQrSvg } from './qr-svg';

describe('ISO 18004 QR SVG generator', () => {
  it('builds a valid square QR matrix for bus scan URLs', () => {
    const url = 'https://bus.example.in/q/abcdefghijklmnopqrstuvwx_123456.ABCDEFGHIJKLMNOPQRSTUV';
    const matrix = buildQrMatrix(url);
    expect(matrix.length).toBeGreaterThanOrEqual(25);
    expect(matrix.every((row) => row.length === matrix.length)).toBe(true);

    // Top-left 7x7 finder outer ring must be dark (true)
    for (let i = 0; i < 7; i++) {
      expect(matrix[0]?.[i]).toBe(true);
      expect(matrix[6]?.[i]).toBe(true);
      expect(matrix[i]?.[0]).toBe(true);
      expect(matrix[i]?.[6]).toBe(true);
    }
    // Timing pattern alternating on row 6 between finders
    expect(matrix[6]?.[8]).toBe(true);
    expect(matrix[6]?.[9]).toBe(false);
    expect(matrix[6]?.[10]).toBe(true);
  });

  it('renders a standalone SVG element with quiet zone', () => {
    const svg = renderQrSvg('https://localhost:5173/q/demo-token-1234567890', 180);
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg).toContain('width="180"');
    expect(svg).toContain('<rect ');
    expect(svg.endsWith('</svg>')).toBe(true);
  });
});
