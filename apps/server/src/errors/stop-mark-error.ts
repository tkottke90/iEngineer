import { HTTPError } from './http.js';

/** PostgreSQL could not take a stop mark; the message reaches the page. */
export class StopMarkUnavailable extends HTTPError {
  override readonly expose = true;
  constructor() {
    super('The stop could not be saved: the database is unavailable', 503);
    this.name = 'StopMarkUnavailable';
  }
}
