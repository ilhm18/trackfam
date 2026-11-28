import {createClient, type SupabaseClient} from '@supabase/supabase-js';

function isValidUrlAndKey(url: string, key: string): boolean {
  return (
    Boolean(url) &&
    Boolean(key) &&
    url.startsWith('https://') &&
    !url.includes('your-project-id.supabase.co') &&
    key !== 'your-supabase-anon-key'
  );
}

const envUrl =
  (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
const envKey =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';

let supabaseInstance: SupabaseClient | null = isValidUrlAndKey(envUrl, envKey)
  ? createClient(envUrl, envKey, {
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    })
  : null;

export function getSupabaseClient(): SupabaseClient | null {
  return supabaseInstance;
}

export function initSupabaseClient(
  url: string,
  anonKey: string
): SupabaseClient | null {
  const cleanUrl = url.trim();
  const cleanKey = anonKey.trim();
  if (!isValidUrlAndKey(cleanUrl, cleanKey)) {
    return supabaseInstance;
  }
  if (!supabaseInstance) {
    supabaseInstance = createClient(cleanUrl, cleanKey, {
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    });
  }
  return supabaseInstance;
}
