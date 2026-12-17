declare module "express" {
  export type RequestHandler = (request: unknown, response: unknown, next: (error?: unknown) => void) => void;

  export interface RouterInstance extends RequestHandler {
    use(...handlers: RequestHandler[]): this;
  }

  export function json(options?: { limit?: string | number }): RequestHandler;
  export function Router(): RouterInstance;
}
