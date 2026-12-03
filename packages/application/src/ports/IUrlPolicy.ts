export interface IUrlPolicy {
  assertAllowed(url: string, allowedHostname: string): Promise<void>;
}
