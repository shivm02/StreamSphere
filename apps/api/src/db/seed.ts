import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { pool } from './pool';
import { runMigrations } from './migrate';

const PLANS = [
  {
    id: 'basic',
    name: 'Basic HD',
    monthly_price_cents: 899,
    max_concurrent_streams: 1,
    max_resolution: '720p',
    features: ['720p HD streaming', '1 active device stream', 'Curated catalog access'],
  },
  {
    id: 'standard',
    name: 'Standard Full HD',
    monthly_price_cents: 1499,
    max_concurrent_streams: 2,
    max_resolution: '1080p',
    features: ['1080p Full HD streaming', '2 simultaneous streams', 'Offline playlist sync'],
  },
  {
    id: 'ultra',
    name: 'Ultra Studio 4K',
    monthly_price_cents: 2199,
    max_concurrent_streams: 4,
    max_resolution: '2160p',
    features: ['4K HDR + Dolby Atmos', '4 simultaneous streams', 'Premiere early access'],
  },
];

const USERS = [
  { email: 'admin@streamsphere.local', name: 'Nadia Vance', role: 'admin', plan: 'ultra', active: true },
  { email: 'editor@streamsphere.local', name: 'Julian Mercer', role: 'content_editor', plan: 'standard', active: true },
  { email: 'ops@streamsphere.local', name: 'Tariq Al-Mansoor', role: 'media_ops', plan: 'ultra', active: true },
  { email: 'support@streamsphere.local', name: 'Claire Beaumont', role: 'subscription_support', plan: 'standard', active: true },
  { email: 'viewer@streamsphere.local', name: 'Devon Brooks', role: 'viewer', plan: 'standard', active: true },
  { email: 'expired@streamsphere.local', name: 'Elena Rostova', role: 'viewer', plan: 'basic', active: false },
];

const CATALOG = [
  {
    slug: 'meridian-zero',
    title: 'Meridian Zero',
    synopsis: 'An Arctic telemetry station intercepts a recurring acoustic pulse beneath the Barents ice shelf, forcing a four-person crew to decode an orbital relay before winter blackout.',
    category: 'Sci-Fi & Thriller',
    tags: ['arctic', 'orbital', 'hard-sci-fi', 'espionage'],
    release_year: 2026,
    maturity_rating: 'TV-14',
    duration_seconds: 6420,
    poster_url: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=800&q=80',
    backdrop_url: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=1600&q=80',
    required_plan: 'basic',
    featured: true,
  },
  {
    slug: 'foundry-of-glass',
    title: 'Foundry of Glass',
    synopsis: 'Inside Murano and Kyoto optical workshops where master glassmakers grind custom cinema lenses for analog directors.',
    category: 'Documentary',
    tags: ['craft', 'cinema', 'optics', 'design'],
    release_year: 2025,
    maturity_rating: 'PG',
    duration_seconds: 5180,
    poster_url: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=800&q=80',
    backdrop_url: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=1600&q=80',
    required_plan: 'basic',
    featured: false,
  },
  {
    slug: 'velodrome-noir',
    title: 'Velodrome Noir',
    synopsis: 'A retired track sprinter uncovers a fixed-gear betting syndicate operating out of post-industrial Antwerp.',
    category: 'Crime & Drama',
    tags: ['cycling', 'noir', 'antwerp', 'thriller'],
    release_year: 2026,
    maturity_rating: 'TV-MA',
    duration_seconds: 7140,
    poster_url: 'https://images.unsplash.com/photo-1517649763962-0c623066013b?auto=format&fit=crop&w=800&q=80',
    backdrop_url: 'https://images.unsplash.com/photo-1517649763962-0c623066013b?auto=format&fit=crop&w=1600&q=80',
    required_plan: 'standard',
    featured: false,
  },
  {
    slug: 'solstice-conductor',
    title: 'Solstice Conductor',
    synopsis: 'Following the high-voltage grid operators balancing Nordic hydro-reservoirs and offshore wind farms during a solar geomagnetic storm.',
    category: 'Documentary',
    tags: ['energy', 'engineering', 'nordic', 'infrastructure'],
    release_year: 2026,
    maturity_rating: 'PG',
    duration_seconds: 4860,
    poster_url: 'https://images.unsplash.com/photo-1473341304170-971dccb5ac1e?auto=format&fit=crop&w=800&q=80',
    backdrop_url: 'https://images.unsplash.com/photo-1473341304170-971dccb5ac1e?auto=format&fit=crop&w=1600&q=80',
    required_plan: 'basic',
    featured: false,
  },
  {
    slug: 'glass-harbor',
    title: 'Glass Harbor',
    synopsis: 'A maritime salvage architect races a Category 5 typhoon to raise a prototype quantum cable ship off the coast of Busan.',
    category: 'Action & Adventure',
    tags: ['maritime', 'salvage', 'storm', 'engineering'],
    release_year: 2026,
    maturity_rating: 'PG-13',
    duration_seconds: 7680,
    poster_url: 'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=800&q=80',
    backdrop_url: 'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=1600&q=80',
    required_plan: 'ultra',
    featured: false,
  },
  {
    slug: 'analog-signal',
    title: 'Analog Signal',
    synopsis: 'Pirate radio engineers in 1994 Bristol build a solar-powered pirate transmitter network that outwits telecom triangulation.',
    category: 'Drama',
    tags: ['music', 'radio', '1990s', 'bristol'],
    release_year: 2025,
    maturity_rating: 'TV-14',
    duration_seconds: 5940,
    poster_url: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?auto=format&fit=crop&w=800&q=80',
    backdrop_url: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?auto=format&fit=crop&w=1600&q=80',
    required_plan: 'basic',
    featured: false,
  },
];

export async function seedDatabase() {
  await runMigrations();

  for (const plan of PLANS) {
    await pool.query(
      `INSERT INTO subscription_plans (id, name, monthly_price_cents, max_concurrent_streams, max_resolution, features)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         monthly_price_cents = EXCLUDED.monthly_price_cents,
         max_concurrent_streams = EXCLUDED.max_concurrent_streams,
         max_resolution = EXCLUDED.max_resolution,
         features = EXCLUDED.features`,
      [
        plan.id,
        plan.name,
        plan.monthly_price_cents,
        plan.max_concurrent_streams,
        plan.max_resolution,
        JSON.stringify(plan.features),
      ]
    );
  }

  const passwordHash = await bcrypt.hash('StreamPass2026!', 10);
  const userIds: Record<string, string> = {};

  for (const u of USERS) {
    const res = await pool.query(
      `INSERT INTO users (email, password_hash, full_name, role)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name, role = EXCLUDED.role
       RETURNING id`,
      [u.email, passwordHash, u.name, u.role]
    );
    const userId = res.rows[0].id;
    userIds[u.email] = userId;

    const periodEnd = u.active
      ? new Date(Date.now() + 30 * 24 * 3600 * 1000)
      : new Date(Date.now() - 3 * 24 * 3600 * 1000);
    const status = u.active ? 'active' : 'expired';

    await pool.query(
      `INSERT INTO subscriptions (user_id, plan_id, status, current_period_end)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id) DO UPDATE SET
         plan_id = EXCLUDED.plan_id,
         status = EXCLUDED.status,
         current_period_end = EXCLUDED.current_period_end`,
      [userId, u.plan, status, periodEnd]
    );
  }

  const adminId = userIds['admin@streamsphere.local'];
  const contentIds: Record<string, string> = {};

  for (const item of CATALOG) {
    const cRes = await pool.query(
      `INSERT INTO contents (
        slug, title, synopsis, category, tags, release_year, maturity_rating,
        duration_seconds, poster_url, backdrop_url, required_plan, status, featured, created_by
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'published',$12,$13)
      ON CONFLICT (slug) DO UPDATE SET
        title = EXCLUDED.title,
        synopsis = EXCLUDED.synopsis,
        category = EXCLUDED.category,
        tags = EXCLUDED.tags,
        required_plan = EXCLUDED.required_plan,
        featured = EXCLUDED.featured,
        status = 'published'
      RETURNING id`,
      [
        item.slug,
        item.title,
        item.synopsis,
        item.category,
        item.tags,
        item.release_year,
        item.maturity_rating,
        item.duration_seconds,
        item.poster_url,
        item.backdrop_url,
        item.required_plan,
        item.featured,
        adminId,
      ]
    );
    const contentId = cRes.rows[0].id;
    contentIds[item.slug] = contentId;

    const existingAsset = await pool.query(
      `SELECT id FROM media_assets WHERE content_id = $1 LIMIT 1`,
      [contentId]
    );

    let assetId: string;
    if (existingAsset.rows.length === 0) {
      const checksum = crypto.createHash('sha256').update(item.slug).digest('hex');
      const aRes = await pool.query(
        `INSERT INTO media_assets (
          content_id, storage_key, original_filename, mime_type, file_size_bytes,
          checksum_sha256, codec, width, height, duration_seconds, status
        )
        VALUES ($1,$2,$3,'video/mp4',482910400,$4,'h264/aac',1920,1080,$5,'published')
        RETURNING id`,
        [
          contentId,
          `masters/${item.slug}/master.mp4`,
          `${item.slug}-master.mp4`,
          checksum,
          item.duration_seconds,
        ]
      );
      assetId = aRes.rows[0].id;
    } else {
      assetId = existingAsset.rows[0].id;
    }

    const profiles = [
      { profile: '1080p', bitrate: 5800, res: '1920x1080' },
      { profile: '720p', bitrate: 2800, res: '1280x720' },
      { profile: '480p', bitrate: 1200, res: '854x480' },
    ];
    for (const p of profiles) {
      await pool.query(
        `INSERT INTO renditions (asset_id, profile, bitrate_kbps, resolution, manifest_key)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (asset_id, profile) DO NOTHING`,
        [assetId, p.profile, p.bitrate, p.res, `hls/${item.slug}/${p.profile}/index.m3u8`]
      );
    }

    await pool.query(
      `INSERT INTO processing_jobs (asset_id, idempotency_key, job_type, status, attempts, metrics)
       VALUES ($1, $2, 'transcode_package', 'completed', 1, '{"durationMs": 412, "renditions": 3}'::jsonb)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [assetId, `seed-transcode-${item.slug}`]
    );
  }

  const viewerId = userIds['viewer@streamsphere.local'];
  if (viewerId && contentIds['meridian-zero']) {
    await pool.query(
      `INSERT INTO watch_progress (user_id, content_id, position_seconds, duration_seconds, completed)
       VALUES ($1, $2, 1840, 6420, FALSE)
       ON CONFLICT (user_id, content_id) DO NOTHING`,
      [viewerId, contentIds['meridian-zero']]
    );

    const plCheck = await pool.query(
      `SELECT id FROM playlists WHERE user_id = $1 AND name = 'Weekend Screening Queue'`,
      [viewerId]
    );
    let playlistId: string;
    if (plCheck.rows.length === 0) {
      const pl = await pool.query(
        `INSERT INTO playlists (user_id, name, description)
         VALUES ($1, 'Weekend Screening Queue', 'Technical thrillers and engineering documentaries')
         RETURNING id`,
        [viewerId]
      );
      playlistId = pl.rows[0].id;
    } else {
      playlistId = plCheck.rows[0].id;
    }

    for (const [idx, slug] of ['meridian-zero', 'solstice-conductor', 'velodrome-noir'].entries()) {
      if (contentIds[slug]) {
        await pool.query(
          `INSERT INTO playlist_items (playlist_id, content_id, position)
           VALUES ($1, $2, $3)
           ON CONFLICT (playlist_id, content_id) DO NOTHING`,
          [playlistId, contentIds[slug], idx + 1]
        );
      }
    }
  }
}

if (require.main === module) {
  seedDatabase()
    .then(async () => {
      console.log('Seed completed successfully.');
      await pool.end();
    })
    .catch(async (err) => {
      console.error('Seed failed:', err);
      await pool.end();
      process.exit(1);
    });
}
