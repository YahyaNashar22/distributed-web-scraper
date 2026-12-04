export type UserRole = "admin" | "viewer";
export interface User {
  id: string;
  email: string;
  passwordHash: string;
  role: UserRole;
}
export interface IUserRepository {
  findByEmail(email: string): Promise<User | null>;
  findById(id: string): Promise<User | null>;
}
