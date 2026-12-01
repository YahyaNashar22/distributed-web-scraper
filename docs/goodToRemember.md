- build the packages/application first to avoid typescript errors ( @scraper/infrastructure depends on the build of @scraper/application)
- @apps/api depends on @scraper/application and @scrapper/infrastructure
- application > infrastructure > api

DemoJobController
|
v
EnqueueDemoJobUseCase
|
v
IJobQueue<DemoJobData>
^
|
BullMQJobQueue<DemoJobData>
|
v
Redis
