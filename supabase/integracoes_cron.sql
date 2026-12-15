-- DoceGestão: busca pedidos do iFood e da Keeta a cada 30 segundos (o iFood exige consulta a cada 30 s).
-- Antes de rodar:
--   1. Em Database > Extensions, ligue pg_cron e pg_net.
--   2. Troque ENDERECO pelo endereço do sistema (ex.: https://mairagayardodoceria.vercel.app).
--   3. Troque SEGREDO pelo mesmo valor que você colocou na variável INTEGRACOES_SEGREDO da Vercel.
-- Não cole o SEGREDO em conversas: ele só vai aqui e na Vercel.

select cron.unschedule('docegestao-integracoes')
where exists (select 1 from cron.job where jobname = 'docegestao-integracoes');

select cron.schedule(
  'docegestao-integracoes',
  '30 seconds',
  $$ select net.http_post(
       url := 'ENDERECO/api/integracoes/sincronizar',
       headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer SEGREDO'),
       body := '{}'::jsonb,
       timeout_milliseconds := 25000
     ) $$
);

-- Para parar: select cron.unschedule('docegestao-integracoes');
