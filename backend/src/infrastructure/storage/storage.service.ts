import { Injectable } from '@nestjs/common';
import * as crypto from 'node:crypto';

@Injectable()
export class StorageService {
  computeContentHash(content: string): string {
    return crypto.createHash('sha256').update(content).digest('hex');
  }
}
