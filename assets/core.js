// LUXUR Ops · core.js
// Lo que todas las secciones comparten: el cliente de Supabase (con el gancho de pruebas),
// escapes y formatos, y el equipo con sus permisos (ver supabase/sql/permisos.sql).
// Nada de estado de sección aquí: eso vive en cada módulo (assets/<seccion>.js).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

export const SUPABASE_URL = "https://nrpgtlcdvtesjbxpkxha.supabase.co";
export const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5ycGd0bGNkdnRlc2pieHBreGhhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg3ODkzNTAsImV4cCI6MjA5NDM2NTM1MH0.ntRHkFobaVK6RW9EYRwoww1ATr8N0zHMzXHM__5x8E0";
export const supabase = window.__mockSupabase || createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

export const MONTH_ABBR = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
export const MONTH_SLUG = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
export const DOW_ABBR = ['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'];

// Estado compartido entre secciones. Se asigna por propiedad (app.user = …) para que todos
// los módulos vean el mismo valor; nunca se reexporta como variable suelta.
export const app = {
  user: null,     // sesión de Supabase Auth (auth.user)
  catalog: [],    // shopify_catalog.products: stock por talla, ventas, foto
  suppliers: [],  // proveedores (tabla suppliers), los carga Producción
  pipeline: [],   // product_pipeline (todas las filas), lo carga Producción
  batches: [],    // production_batches, lo carga Producción
};
export const FA_SIZE_ORDER = ['XS','S','M','L','XL','XXL','XXXL'];
export function sizeOrderIndex(s){
  const idx = FA_SIZE_ORDER.indexOf((s || '').toUpperCase().trim());
  return idx === -1 ? 99 : idx;
}
// Foto del catálogo por gid o por título exacto
export function findCatalogPhoto(name, gid){
  const cat = app.catalog || [];
  if (gid){ const m = cat.find(p => p.gid === gid); if (m && m.image) return m.image; }
  if (!name) return null;
  const t = String(name).toLowerCase();
  const m = cat.find(p => (p.title || '').toLowerCase() === t);
  return (m && m.image) || null;
}

// Días desde que el producto se creó en Shopify (hora Bogotá); 999 si no se sabe
export function daysSinceCreated(p){
  const t = Date.parse(p.createdAt || '');
  if (isNaN(t)) return 999;
  return Math.max(0, Math.floor((Date.now() - 5 * 3600_000 - t) / 86400_000));
}

export function escapeHtml(s){ return String(s||'').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
// "2026-12-09" → "9 Dic"
export function rtFmtD(iso){
  if (!iso) return '';
  const p = iso.split('-');
  return `${parseInt(p[2])} ${MONTH_ABBR[parseInt(p[1]) - 1]}`;
}
// Nombre corto de producto para tarjetas: sin "JEAN", "TANK TOP" → "TT"
export function shortNameFa(t){
  return (t || '')
    .replace(/^JEAN\s+/i,'')
    .replace(/^TANK\s+TOP\s+/i,'TT ')
    .trim();
}
export function fmtMoneyShort(n){
  if (!n) return '$0';
  if (n >= 1_000_000) return `$${(n/1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `$${Math.round(n/1000)}K`;
  return `$${Math.round(n)}`;
}
export function fmtCOP(n){
  if (!n || !isFinite(n)) return '$0';
  if (n >= 1_000_000) return `~$${(n/1_000_000).toFixed(1)}M cop`;
  if (n >= 10_000)    return `~$${Math.round(n/1000)}K cop`;
  return `~$${Math.round(n)} cop`;
}

// === Equipo y permisos como datos ===
// Todo sale de team_members: quién es cada quien (name, role, color), con qué otros correos
// entra (aliases) y qué puede ver (perms: approve, launches, payments, collection, admin).
// Nada de listas de correos en el código: para dar o quitar acceso se edita la fila.
export const team = { list: [], me: null };
export async function loadTeam(){
  try {
    const [{ data: list }, { data: me }] = await Promise.all([
      supabase.from('team_members').select('email,name,role,color,focus,can_approve,aliases,perms,active').eq('active', true).order('name'),
      supabase.rpc('team_me'),
    ]);
    team.list = list || [];
    team.me = me || null;
  } catch(e){ console.warn('loadTeam', e); }
  return team;
}
export function canonicalEmail(e){
  const low = (e || '').toLowerCase();
  const m = team.list.find(t => Array.isArray(t.aliases) && t.aliases.includes(low));
  return m ? m.email : low;
}
export function hasPerm(p){
  const me = team.me;
  if (!me) return false;
  if (p === 'approve' && (me.can_approve || me.role === 'lead' || me.role === 'admin')) return true;
  return Array.isArray(me.perms) && me.perms.includes(p);
}
