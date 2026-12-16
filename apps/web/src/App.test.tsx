import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from './App';

describe('Web PWA shell', () => {
  it('renders the application title and timezone', () => {
    const html = renderToString(<App />);
    expect(html).toContain('Bus Booking Platform');
    expect(html).toContain('Asia/Kolkata');
  });
});
