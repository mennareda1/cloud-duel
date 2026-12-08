/**
 * Bundle entry: one zip, two Lambda functions (Terraform sets the handler).
 *   index.handler     the API behind API Gateway
 *   index.replicator  the DynamoDB Streams -> Azure sync
 */
export { handler } from './handler.js';
export { replicator } from './replicator.js';
