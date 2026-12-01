-- Keep the current checkout implementation (including the deployed channel, stock and seller
-- integrations). Widen only the intermediate percentage calculation, which can exceed bigint
-- for valid high-value carts even though the rounded cent result fits comfortably in bigint.
do $migration$
declare
  definition text := pg_get_functiondef('private.create_order_transaction_without_request_hash(jsonb,text,text,text)'::regprocedure);
  previous text := '((v_adjustment_base * v_payment.adjustment_bps + 5000) / 10000)';
  corrected text := 'div(v_adjustment_base::numeric * v_payment.adjustment_bps + 5000, 10000)::bigint';
begin
  if cardinality(string_to_array(definition,previous)) <> 2 then
    raise exception 'Unexpected checkout percentage calculation; review the installed function before migration';
  end if;
  execute replace(definition,previous,corrected);
end;
$migration$;
