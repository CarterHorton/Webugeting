/**
 * Pages Function: forwards every /api/* request (including WebSocket upgrades for chat)
 * to the API Worker over a service binding. The Worker is not exposed publicly, so
 * all traffic arrives through the Pages origin over TLS.
 */
interface PagesEnv {
  API: Fetcher;
}

export const onRequest: PagesFunction<PagesEnv> = ({ request, env }) => env.API.fetch(request);
