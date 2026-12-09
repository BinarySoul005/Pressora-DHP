import type { Request, Response } from 'express';
import { createServerApp } from '../build/server.bundle.js';

let appPromise: ReturnType<typeof createServerApp> | undefined;

export default async function handler(req: Request, res: Response): Promise<void> {
  const parsedUrl = new URL(req.url || '/', 'https://vercel.local');
  const routePath = parsedUrl.searchParams.get('_vercel_route');
  if (routePath) {
    parsedUrl.searchParams.delete('_vercel_route');
    req.url = `${routePath}${parsedUrl.search}`;
  }

  appPromise ??= createServerApp();
  const app = await appPromise;
  app(req, res);
}
