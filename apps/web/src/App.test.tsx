import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from './App';

describe('Web PWA shell', () => {
  it('renders public trip search and timezone', () => {
    const html = renderToString(<App />);
    expect(html).toContain('Bus Booking Platform');
    expect(html).toContain('Asia/Kolkata');
    expect(html).toContain('Find a Bus');
  });

  it('renders operator portal login when visiting /operator', () => {
    const html = renderToString(<App initialPath="/operator" />);
    expect(html).toContain('Operator Admin Login');
  });
});
