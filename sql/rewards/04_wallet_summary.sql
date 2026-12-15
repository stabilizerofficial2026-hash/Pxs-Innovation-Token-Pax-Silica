-- PROJECT B (rewards): wallet summary used by GET /api/wallet.
-- This function is intentionally server-only. Project B has no browser-facing auth flow.

create or replace function public.rewards_wallet_summary(p_player_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_available numeric(18,4);
  v_pending numeric(18,4);
  v_total_earned numeric(18,4);
  v_by_kind jsonb;
  v_recent jsonb;
begin
  if p_player_id is null then
    raise exception 'player id required';
  end if;

  select w.available_balance, w.pending_balance
    into v_available, v_pending
    from public.wallets w
   where w.player_id = p_player_id;

  if not found then
    raise exception 'Player wallet not found';
  end if;

  select coalesce(sum(l.amount), 0)::numeric(18,4)
    into v_total_earned
    from public.reward_ledger l
   where l.player_id = p_player_id;

  select coalesce(
           jsonb_object_agg(k.kind, k.total_amount),
           '{}'::jsonb
         )
    into v_by_kind
    from (
      select l.kind, sum(l.amount)::numeric(18,4) as total_amount
        from public.reward_ledger l
       where l.player_id = p_player_id
       group by l.kind
    ) k;

  select coalesce(
           jsonb_agg(
             jsonb_build_object(
               'id', r.id,
               'kind', r.kind,
               'amount', r.amount,
               'created_at', r.created_at
             ) order by r.created_at desc
           ),
           '[]'::jsonb
         )
    into v_recent
    from (
      select l.id, l.kind, l.amount, l.created_at
        from public.reward_ledger l
       where l.player_id = p_player_id
       order by l.created_at desc
       limit 10
    ) r;

  return jsonb_build_object(
    'available', coalesce(v_available, 0),
    'pending', coalesce(v_pending, 0),
    'total_earned', coalesce(v_total_earned, 0),
    'by_kind', coalesce(v_by_kind, '{}'::jsonb),
    'recent', coalesce(v_recent, '[]'::jsonb)
  );
end;
$$;

-- Only the trusted backend uses the Project B secret key (service_role).
revoke all on function public.rewards_wallet_summary(uuid) from public, anon, authenticated;
grant execute on function public.rewards_wallet_summary(uuid) to service_role;
