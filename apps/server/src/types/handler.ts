/** Framework-agnostic handler contract. Handlers must not import express. */
export interface HandlerRequest<TBody = unknown> {
  params: Record<string, string | string[]>;
  query: Record<string, unknown>;
  body: TBody;
}

export interface HandlerResponse<TBody = unknown> {
  status: number;
  body: TBody;
}

export type Handler<TReqBody = unknown, TResBody = unknown> = (
  req: HandlerRequest<TReqBody>,
) => HandlerResponse<TResBody> | Promise<HandlerResponse<TResBody>>;
