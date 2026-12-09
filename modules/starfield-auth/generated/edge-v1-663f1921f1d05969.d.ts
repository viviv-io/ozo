export interface AppleAuthorizationInput {
  clientId: string;
  redirectUri: string;
  sessionSecret: string;
  now?: number;
}

export interface AppleBootstrapAuthorizationInput extends AppleAuthorizationInput {
  bootstrapPassword: string;
  bootstrapHash: string;
}

export interface AppleCallbackInput {
  clientId: string;
  teamId: string;
  keyId: string;
  privateKey: string;
  ownerSubject: string;
  sessionSecret: string;
  redirectUri: string;
  transactionCookie: string;
  code: string;
  state: string;
  now?: number;
  fetcher?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  jwks?: {
    keys: Array<{ kty: string; kid?: string; use?: string; alg?: string; n: string; e: string }>;
  };
}

export type AppleBootstrapInput = Omit<AppleCallbackInput, 'ownerSubject'>;

export type AppleBootstrapStage = 'transaction_decrypt' | 'client_secret_sign' | 'apple_exchange' | 'id_token_missing' | 'apple_token_verify';
export declare class StarfieldAuthStageError extends Error {
  readonly stage: AppleBootstrapStage;
}
export interface AppleKeyPreflightInput {
  clientId: string;
  teamId: string;
  keyId: string;
  privateKey: string;
  now?: number;
}

export interface AppleSessionSealInput {
  sessionSecret: string;
  subject: string;
  ownerSubject: string;
  csrfToken: string;
  issuedAt?: number;
  expiresInSeconds?: number;
  now?: number;
}

export interface AppleSessionOpenInput {
  sessionSecret: string;
  cookieValue: string;
  ownerSubject: string;
  now?: number;
  revokedBefore?: number;
}

export interface AppleSessionRotateInput extends AppleSessionOpenInput {
  csrfToken: string;
}

export declare function createAppleAuthorization(input: AppleAuthorizationInput): Promise<{
  url: string;
  transactionCookie: string;
}>;

export declare function createAppleBootstrapAuthorization(input: AppleBootstrapAuthorizationInput): Promise<{
  url: string;
  transactionCookie: string;
}>;

export declare function preflightAppleKey(input: AppleKeyPreflightInput): Promise<void>;

export declare function verifyAppleCallback(input: AppleCallbackInput): Promise<{
  subject: string;
  nonce: string;
}>;

export declare function verifyAppleBootstrap(input: AppleBootstrapInput): Promise<{
  subject: string;
  nonce: string;
}>;

export declare function sealAppleSession(input: AppleSessionSealInput): Promise<{
  cookieValue: string;
  expiresAt: number;
}>;

export declare function openAppleSession(input: AppleSessionOpenInput): Promise<{
  subject: string;
  expiresAt: number;
  csrfToken: string;
}>;

export declare function rotateAppleSession(input: AppleSessionRotateInput): Promise<{
  cookieValue: string;
  expiresAt: number;
}>;
