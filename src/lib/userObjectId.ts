import { ObjectId } from "mongodb";

/**
 * Better Auth's MongoDB adapter stores user identifiers in `_id` as ObjectId
 * while session user.id / stored foreign keys are 24-char hex strings.
 */
export function toUserObjectId(userId: string): ObjectId | null {
  if (!/^[0-9a-fA-F]{24}$/.test(userId)) {
    return null;
  }
  return new ObjectId(userId);
}
