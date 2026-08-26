import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';

/**
 * Single exit point for every error.
 *
 * Two goals: give the mobile apps a stable machine-readable shape, and make
 * sure a database constraint message never leaks table names to a client.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exception');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse();
    const req = ctx.getRequest();
    const traceId = req.headers?.['x-request-id'] ?? randomUUID();

    const { status, code, message, details } = this.normalise(exception);

    if (status >= 500) {
      this.logger.error(
        { traceId, path: req.url, method: req.method, err: exception },
        `Unhandled error: ${message}`,
      );
    } else {
      this.logger.warn({ traceId, path: req.url, code }, message);
    }

    res.status(status).send({
      error: {
        code,
        // 5xx messages are deliberately generic; the detail lives in the logs.
        message: status >= 500 ? 'An unexpected error occurred.' : message,
        details: status >= 500 ? undefined : details,
        traceId,
      },
    });
  }

  private normalise(exception: unknown): {
    status: number;
    code: string;
    message: string;
    details?: unknown;
  } {
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        return { status, code: this.codeFor(status), message: body };
      }
      const obj = body as Record<string, unknown>;
      return {
        status,
        code: (obj.code as string) ?? this.codeFor(status),
        message: Array.isArray(obj.message)
          ? (obj.message as string[]).join('; ')
          : ((obj.message as string) ?? exception.message),
        details: obj.details ?? (Array.isArray(obj.message) ? obj.message : undefined),
      };
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      switch (exception.code) {
        case 'P2002':
          return {
            status: HttpStatus.CONFLICT,
            code: 'DUPLICATE',
            message: 'This record already exists.',
          };
        case 'P2025':
          return {
            status: HttpStatus.NOT_FOUND,
            code: 'NOT_FOUND',
            message: 'The requested record was not found.',
          };
        case 'P2003':
          return {
            status: HttpStatus.BAD_REQUEST,
            code: 'INVALID_REFERENCE',
            message: 'A referenced record does not exist.',
          };
        case 'P2034':
          return {
            status: HttpStatus.CONFLICT,
            code: 'WRITE_CONFLICT',
            message: 'The request conflicted with another operation. Please retry.',
          };
        default:
          break;
      }
    }

    if (exception instanceof Prisma.PrismaClientValidationError) {
      return {
        status: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_ERROR',
        message: 'The request payload was rejected.',
      };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: (exception as Error)?.message ?? 'Unknown error',
    };
  }

  private codeFor(status: number): string {
    const map: Record<number, string> = {
      400: 'BAD_REQUEST',
      401: 'UNAUTHENTICATED',
      403: 'FORBIDDEN',
      404: 'NOT_FOUND',
      409: 'CONFLICT',
      422: 'UNPROCESSABLE',
      429: 'RATE_LIMITED',
    };
    return map[status] ?? 'ERROR';
  }
}
