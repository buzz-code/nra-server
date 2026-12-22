import { Request } from 'express';

export interface IAuthenticatedUser {
    id: number;
    email: string;
    name: string;
    permissions: Record<string, boolean>;
    effective_id?: number;
    impersonated?: boolean;
    additionalData?: any;
    yemotLegacyRouteDeadline?: string | null;
    readOnlyMessage?: string | null;
}

export interface AuthenticatedRequest extends Request {
    user: IAuthenticatedUser;
}

declare global {
    namespace Express {
        interface User extends IAuthenticatedUser {}
    }
}
