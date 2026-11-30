/* =========================================================
   PBFA backend connection (Supabase)

   These two values are PUBLIC by design – they are meant to be in the
   website. They only allow what the database security rules permit
   (reading published content). Never put the "service_role" key or the
   database password here or anywhere in this repository.

   Find them in Supabase: Project Settings → API (or "API Keys")
     SUPABASE_URL       → Project URL   (https://xxxx.supabase.co)
     SUPABASE_ANON_KEY  → anon / public key  (or the "publishable" key)

   While these are empty, the site simply uses the built-in content in
   assets/js/data/*.js (the fallback), and the admin panel explains how
   to connect.
   ========================================================= */
export const SUPABASE_URL = "https://pgvzyyjdqzyqxtqziews.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_T0NNPsiO3R60AEh99ghH8A_SVWjVSb5";
