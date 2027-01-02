//#region imports
import type { RequestHandler } from 'express';
import type multerType from 'multer';
import {
  TaonClientMiddlewareInterceptOptions,
  TaonServerMiddlewareInterceptOptions,
} from 'ng2-rest/src';
import { Observable } from 'rxjs';
import { crossPlatformPath, fse, path } from 'tnp-core/src';
import { UtilsOs } from 'tnp-core/src';
import { Readable } from 'node:stream'; // @backend

import { TaonMiddleware } from '../decorators/classes/middleware-decorator';
import { requestToFormData } from '../helpers/express-request-to-form-data';

import {
  TaonBaseMiddleware,
  TaonAdditionalMiddlewareMethodInfo,
} from './base-middleware';
//#endregion

/**
 * @deprecated
 * DON'T USE WITH TaonBaseStorageController!
 *
 * Configurable file upload middleware (multer based)
 */
@TaonMiddleware({
  className: 'TaonBaseFileUploadMiddleware',
})
export class TaonBaseFileUploadMiddleware extends TaonBaseMiddleware {
  async interceptServerMethod(
    { req, res, next }: TaonServerMiddlewareInterceptOptions,
    { methodName, expressPath }: TaonAdditionalMiddlewareMethodInfo,
  ): Promise<void> {
    if ('raw' in req && req.raw instanceof Request) {
      if (UtilsOs.isRunningInCloudflareWorker()) {
        next();
        return;
      }
      //#region @websqlOnly
      if (UtilsOs.isWebSQL) {
        await requestToFormData(req);
        next();
        return;
      }
      //#endregion
      //#region @backend
      const incoming = Object.assign(
        Readable.from([new Uint8Array(await req.raw.arrayBuffer())]),
        req,
      );
      await new Promise<void>((resolve, reject) => {
        this.middleware()(incoming, res, error => {
          if (error) {
            reject(error);
            return;
          }
          req.files = incoming.files;
          req.body = incoming.body;
          next();
          resolve();
        });
      });
      return;
      //#endregion
    }
    return this.middleware()(req, res, next);
  }

  //#region upload Dir
  uploadDir(): string {
    return crossPlatformPath([this.ctx.cwd, 'uploaded-files']);
  }
  //#endregion

  //#region storage
  storage(): multerType.StorageEngine {
    //#region @backendFunc
    const uploadDir = this.uploadDir();
    if (!fse.existsSync(uploadDir)) {
      try {
        fse.mkdirSync(uploadDir, { recursive: true });
      } catch (error) {}
    }
    const crypto = require('crypto');
    const multer = require('multer');
    return multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, uploadDir),
      filename: (_req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        const base = path
          .basename(file.originalname, ext)
          .replace(/[^\w.-]/g, '_');
        const uniq = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
        const filenameToProcess = `${base}-${uniq}${ext}`;
        cb(null, filenameToProcess);
      },
    });
    //#endregion
  }
  //#endregion

  //#region upload
  upload(): multerType.Multer {
    //#region @backendFunc
    const multer = require('multer');
    return multer({
      storage: this.storage(),
      limits: { fileSize: 1024 * 1024 * 1024 }, // 1 GiB cap; tweak as needed
      // TODO implement file filter if needed
      // fileFilter: (_req, file, cb) => {
      //   // accept only .zip by filename extension
      //   if (path.extname(file.originalname).toLowerCase() !== '.zip') {
      //     return cb(new Error('Only .zip files are allowed'));
      //   }
      //   cb(null, true);
      // },
    });
    //#endregion
  }
  //#endregion

  //#region middleware
  middleware(): RequestHandler {
    //#region @backendFunc
    return this.upload().any();
    //#endregion
  }
  //#endregion
}
