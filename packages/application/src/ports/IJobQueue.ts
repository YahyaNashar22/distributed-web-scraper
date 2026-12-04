export interface IJobQueue<TData> {
  enqueue(data: TData, jobId?: string): Promise<string>;
}
