import { APP_TIMEZONE } from '@bus-booking/shared';

export function App() {
  return (
    <main
      style={{
        fontFamily: 'system-ui, -apple-system, sans-serif',
        maxWidth: '480px',
        margin: '2rem auto',
        padding: '0 1rem',
      }}
    >
      <h1>Bus Booking Platform</h1>
      <p>Mobile-first PWA shell ready (Timezone: {APP_TIMEZONE}).</p>
    </main>
  );
}
