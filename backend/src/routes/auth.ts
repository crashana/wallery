import type { FastifyInstance } from 'fastify';
import { endSession, isSignedIn, passwordMatches, startSession } from '../auth.ts';
import { config, DEFAULT_PASSWORD } from '../config.ts';

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.get('/session', async (request) => {
    const signedIn = isSignedIn(request);
    return { signedIn, defaultPassword: signedIn && config.adminPassword === DEFAULT_PASSWORD };
  });

  app.post<{ Body: { password: string } }>(
    '/login',
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '10 minutes',
          errorResponseBuilder: () => ({
            statusCode: 429,
            error: 'Too many attempts. Wait ten minutes and try again.',
          }),
        },
      },
      schema: {
        body: {
          type: 'object',
          required: ['password'],
          properties: { password: { type: 'string', maxLength: 500 } },
        },
      },
    },
    async (request, reply) => {
      if (!passwordMatches(request.body.password)) {
        return reply.code(401).send({ error: 'That password is not right.' });
      }
      startSession(reply);
      return { signedIn: true, defaultPassword: config.adminPassword === DEFAULT_PASSWORD };
    },
  );

  app.post('/logout', async (_request, reply) => {
    endSession(reply);
    return { signedIn: false };
  });
}
