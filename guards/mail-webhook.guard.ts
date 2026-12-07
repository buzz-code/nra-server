import { Injectable, CanActivate, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'crypto';

// Secures the n8n-called handle-email webhook via a shared secret header.
// Fails closed: without MAIL_WEBHOOK_SECRET configured, the webhook is rejected.
@Injectable()
export class MailWebhookGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const requiredSecret = process.env.MAIL_WEBHOOK_SECRET;
    if (!requiredSecret) {
      throw new UnauthorizedException('MAIL_WEBHOOK_SECRET is not configured');
    }

    const request = context.switchToHttp().getRequest();
    const providedSecret = request.headers['x-webhook-secret'];

    if (typeof providedSecret !== 'string' || !safeEqual(providedSecret, requiredSecret)) {
      throw new UnauthorizedException();
    }

    return true;
  }
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
