import type { CreateTableCommandInput } from '@aws-sdk/client-dynamodb';

/**
 * Single-table design: users, polls and votes share one DynamoDB table and
 * are told apart by the key prefixes below. One table means one resource to
 * secure, monitor and stream for cross-cloud sync.
 *
 *  Item            pk                 sk                gsi1pk            gsi1sk
 *  ─────────────   ────────────────   ───────────────   ───────────────   ──────────────────
 *  User            USER#<id>          PROFILE
 *  Email lock      EMAIL#<email>      EMAIL
 *  Poll            POLL#<id>          META              OWNER#<ownerId>   <createdAt>#<id>
 *  Join-code lock  CODE#<code>        CODE
 *  Vote            POLL#<pollId>      VOTE#<studentId>
 *
 * Votes are stored under their poll's key, so one query returns all of a
 * poll's votes. The "lock" items guarantee unique emails and join codes.
 *
 * Keep this definition in sync with infra/modules/aws_app (Terraform).
 */
export const GSI1 = 'gsi1';

export function tableDefinition(tableName: string): CreateTableCommandInput {
  return {
    TableName: tableName,
    BillingMode: 'PAY_PER_REQUEST', // on-demand: no idle cost, scales automatically
    AttributeDefinitions: [
      { AttributeName: 'pk', AttributeType: 'S' },
      { AttributeName: 'sk', AttributeType: 'S' },
      { AttributeName: 'gsi1pk', AttributeType: 'S' },
      { AttributeName: 'gsi1sk', AttributeType: 'S' },
    ],
    KeySchema: [
      { AttributeName: 'pk', KeyType: 'HASH' },
      { AttributeName: 'sk', KeyType: 'RANGE' },
    ],
    GlobalSecondaryIndexes: [
      {
        IndexName: GSI1,
        KeySchema: [
          { AttributeName: 'gsi1pk', KeyType: 'HASH' },
          { AttributeName: 'gsi1sk', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      },
    ],
    // Change stream, used later to sync changes to Azure.
    StreamSpecification: { StreamEnabled: true, StreamViewType: 'NEW_IMAGE' },
  };
}

export const keys = {
  user: (id: string) => ({ pk: `USER#${id}`, sk: 'PROFILE' }),
  email: (email: string) => ({ pk: `EMAIL#${email}`, sk: 'EMAIL' }),
  poll: (id: string) => ({ pk: `POLL#${id}`, sk: 'META' }),
  code: (code: string) => ({ pk: `CODE#${code}`, sk: 'CODE' }),
  vote: (pollId: string, studentId: string) => ({ pk: `POLL#${pollId}`, sk: `VOTE#${studentId}` }),
};
