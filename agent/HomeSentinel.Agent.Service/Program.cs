using HomeSentinel.Agent.Service.AgentHost;

var builder = Host.CreateApplicationBuilder(args);
builder.Services.AddWindowsService(options =>
{
    options.ServiceName = "HomeSentinel Agent Service";
});
builder.Services.AddHostedService<AgentWorker>();

var host = builder.Build();
host.Run();
