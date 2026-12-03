import { handleApiRequest } from './src/server/geminiApi.ts';

type WorkerEnv = Env & {
  GEMINI_API_KEY?: string;
};

export default {
  async fetch(request: Request, env: WorkerEnv, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/')) {
      let body: unknown = undefined;
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        try {
          body = await request.json();
        } catch {
          return Response.json({ error: '请求体必须为有效的 JSON 格式。' }, { status: 400 });
        }
      }

      const result = await handleApiRequest(
        url.pathname,
        request.method,
        body,
        env.GEMINI_API_KEY,
      );

      if (!result) {
        return Response.json({ error: 'API route not found.' }, { status: 404 });
      }

      return Response.json(result.body, { status: result.status });
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<WorkerEnv>;
