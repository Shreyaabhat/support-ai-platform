export interface TokenStore {
  get(): string | null;
  set(token: string | null): void;
}

// The access token is kept in a plain variable, never in localStorage, so a script
// injected into the page cannot read it from browser storage.
export function createTokenStore(): TokenStore {
  let token: string | null = null;
  return {
    get: () => token,
    set: (value) => {
      token = value;
    },
  };
}

export const tokenStore = createTokenStore();