import { z } from 'zod';

/** ID token claims issued by the OIDC provider (Authentik). Unlisted claims, such as `entitlements`, are stripped. */
export const IdTokenClaimsSchema = z.object({
  iss: z.url(),
  sub: z.string(),
  
  // OIDC allows a single audience or a list.
  aud: z.union([z.string(), z.array(z.string())]),
  exp: z.number().int(),
  iat: z.number().int(),
  auth_time: z.number().int().optional(),
  acr: z.string().optional(),
  jti: z.string().optional(),

  // Present only when the matching scope (email, profile) was granted.
  email: z.email().optional(),
  email_verified: z.boolean().optional(),
  name: z.string().optional(),
  given_name: z.string().optional(),
  preferred_username: z.string().optional(),
  nickname: z.string().optional(),

  roles: z.array(z.string()).default([]),
  groups: z.array(z.string()).default([])
});

export type IdTokenClaims = z.infer<typeof IdTokenClaimsSchema>;
