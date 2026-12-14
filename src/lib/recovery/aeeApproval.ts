import { isStaffSuperuser } from '@/lib/auth/roles'

const MYLENA_ROCHA_USER_ID = 28

export function canApproveRecoveryAee(user: { id: number; role: string }): boolean {
  return user.id === MYLENA_ROCHA_USER_ID || isStaffSuperuser(user.role)
}
