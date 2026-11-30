import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'StreamSphere | Cinema & Documentary Streaming',
  description: 'Curated feature films, technical documentaries, and adaptive HLS streaming.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-obsidian text-alabaster antialiased selection:bg-cinema selection:text-obsidian">
        {children}
      </body>
    </html>
  );
}
