/**
 * Thin S3 adapter for the derivations worker.
 *
 * The worker reads a material's original bytes and writes derived JPEGs; the on-demand page render
 * (page-render.worker.ts) also lists a material's rendered pages (to hold the per-material cap) and
 * deletes the one it just wrote when the material was deleted under it. A narrow interface keeps
 * the AWS SDK imports out of the processors and lets tests hand the worker an in-memory fake, the
 * same seam `scan/s3.ts` establishes for the file-scan worker. Originals are only ever read;
 * derived images are written under new keys, so an "original untouched" acceptance is provable
 * against the fake's object map.
 */

import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

export interface DerivationS3Client {
  getObject(params: {
    Bucket: string;
    Key: string;
  }): Promise<{ Body?: AsyncIterable<Uint8Array> | undefined }>;
  putObject(params: {
    Bucket: string;
    Key: string;
    Body: Uint8Array;
    ContentType: string;
  }): Promise<void>;
  /** Every key under `Prefix`, paginating internally. */
  listKeys(params: { Bucket: string; Prefix: string }): Promise<string[]>;
  deleteObject(params: { Bucket: string; Key: string }): Promise<void>;
}

export function createDerivationS3(options: {
  region: string;
  endpoint?: string;
}): DerivationS3Client {
  const client = new S3Client({
    region: options.region,
    ...(options.endpoint ? { endpoint: options.endpoint, forcePathStyle: true } : {}),
  });

  return {
    async getObject(params) {
      const response = await client.send(
        new GetObjectCommand({ Bucket: params.Bucket, Key: params.Key }),
      );
      return { Body: response.Body as AsyncIterable<Uint8Array> | undefined };
    },

    async putObject(params) {
      await client.send(
        new PutObjectCommand({
          Bucket: params.Bucket,
          Key: params.Key,
          Body: params.Body,
          ContentType: params.ContentType,
        }),
      );
    },

    async listKeys(params) {
      const keys: string[] = [];
      let continuationToken: string | undefined;
      do {
        const page = await client.send(
          new ListObjectsV2Command({
            Bucket: params.Bucket,
            Prefix: params.Prefix,
            ContinuationToken: continuationToken,
          }),
        );
        for (const item of page.Contents ?? []) {
          if (item.Key) keys.push(item.Key);
        }
        continuationToken = page.NextContinuationToken;
      } while (continuationToken);
      return keys;
    },

    async deleteObject(params) {
      await client.send(new DeleteObjectCommand({ Bucket: params.Bucket, Key: params.Key }));
    },
  };
}
