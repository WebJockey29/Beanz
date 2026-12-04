export interface VercelRoute {
  src?: string;
  dest?: string;
  headers?: Record<string, string>;
  continue?: boolean;
  handle?: 'filesystem';
}
export declare const API_FUNCTION: '/api';
export declare const routes: VercelRoute[];
export interface ResolvedRoute {
  kind: 'function' | 'static' | 'notfound';
  path: string;
  headers: Record<string, string>;
}
export declare function resolveRoute(pathname: string, hasStatic: (path: string) => boolean, rules?: VercelRoute[]): ResolvedRoute;
