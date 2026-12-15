# Peakconomics

Bilingual (`ID` / `EN`) OSN Economics competitive learning, problem-solving, timed contest, and multiplayer platform built with **Next.js 15 (App Router)**, **TypeScript**, **Tailwind CSS**, and **Supabase** (`@supabase/ssr`, PostgreSQL RLS, Google OAuth, and Realtime).

The database starts 100% blank—there are no fake users, mock problems, or demo switchers.

---

## Setup Instructions

### 1. Environment Variables
Copy `.env.example` to `.env.local` and fill in your Supabase project credentials:

```env
NEXT_PUBLIC_SUPABASE_URL=https://<your-project>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<your-anon-key>
SUPABASE_SERVICE_ROLE_KEY=<your-service-role-key>
ADMIN_EMAIL=<your-gmail-address>
```

### 2. Apply Supabase SQL Migrations
Run the two migrations in order via the **Supabase SQL Editor** (or `supabase db push`):

1. `supabase/migrations/001_initial_schema.sql` — creates all tables, Row Level Security policies, public views (`public_profiles`, `public_submissions`, `problem_stats`), atomic room-joining RPC (`join_room`), and Realtime publications.
2. `supabase/migrations/002_auth_profiles.sql` — creates the `on_auth_user_created` trigger on `auth.users` that initializes `public.profiles` (automatically granting `role = 'admin'` to the first user on a blank database).

### 3. Enable Google (Gmail) OAuth in Supabase
In your Supabase Dashboard:
1. Go to **Authentication → Providers → Google**, enable it, and paste your Google OAuth Client ID and Secret.
2. Under **Authentication → URL Configuration**, add your redirect URL:
   - Local development: `http://localhost:3000/auth/callback`
   - Production: `https://<your-domain>/auth/callback`

### 4. Run Locally

```bash
npm install
npm run dev
```

Sign in with Google on `/login`, complete your handle on `/onboarding`, and use **Setter Studio** (`/setter`) to create and publish bilingual OSN Economics problems (`MCQ`, `NUMERIC`, `JOURNAL`, `ESSAY`).
