import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import StreamSphereApp from '../src/components/StreamSphereApp';

describe('StreamSphere Frontend Component Suite (Assessment 01 & 12)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [
          {
            id: '11111111-1111-1111-1111-111111111111',
            slug: 'meridian-zero',
            title: 'Meridian Zero',
            synopsis: 'Arctic acoustic telemetry thriller.',
            category: 'Sci-Fi & Thriller',
            tags: ['arctic'],
            release_year: 2026,
            maturity_rating: 'TV-14',
            duration_seconds: 6420,
            poster_url: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa',
            backdrop_url: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa',
            required_plan: 'basic',
            status: 'published',
            featured: true,
          },
        ],
      }),
    }) as any;
  });

  it('renders broadcast navigation, quick account selector, and featured catalog title', async () => {
    render(<StreamSphereApp />);
    expect(screen.getByText(/Subscriber & Operator Sign-In/i)).toBeTruthy();
    await waitFor(() => {
      expect(screen.getAllByText('Meridian Zero').length).toBeGreaterThan(0);
    });
  });
});
