import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { precisa } from './env.js';

let cliente: SupabaseClient | null = null;

export function db(): SupabaseClient {
  if (!cliente) {
    cliente = createClient(precisa('SUPABASE_URL'), precisa('SUPABASE_SECRET_KEY'), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cliente;
}
