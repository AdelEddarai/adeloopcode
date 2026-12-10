/**
 * Minimal local types for `pg` until `@types/pg` is installed
 * (dev install was interrupted — see README.md "Next install step").
 * Delete this file once `@types/pg` is added as a devDependency.
 */
declare module "pg" {
  export class Pool {
    constructor(config?: { connectionString?: string });
  }
  const pg: { Pool: typeof Pool };
  export default pg;
}
