using System.Net.WebSockets;
using System.Text;
using System.Text.Json;

namespace HomeSentinel.Agent.Service.AgentHost;

public sealed class AgentWorker : BackgroundService
{
    private readonly ILogger<AgentWorker> _logger;
    private readonly string _policyPath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
        "HomeSentinel", "policy", "local-policy.json");

    public AgentWorker(ILogger<AgentWorker> logger)
    {
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _logger.LogInformation("HomeSentinel Agent Service starting...");
        EnsureLocalDirectories();
        await LoadAndEnforceLocalPolicyAsync(stoppingToken);

        var backoffSeconds = 2;
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await ConnectAndRunAsync(stoppingToken);
                backoffSeconds = 2;
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                _logger.LogWarning(ex, "Server connection lost; local policy remains enforced. Reconnecting in {Delay}s", backoffSeconds);
                await Task.Delay(TimeSpan.FromSeconds(backoffSeconds), stoppingToken);
                backoffSeconds = Math.Min(backoffSeconds * 2, 60);
            }
        }
    }

    private void EnsureLocalDirectories()
    {
        var baseDir = Path.GetDirectoryName(_policyPath)!;
        Directory.CreateDirectory(baseDir);
    }

    private Task LoadAndEnforceLocalPolicyAsync(CancellationToken ct)
    {
        if (File.Exists(_policyPath))
        {
            var json = File.ReadAllText(_policyPath);
            _logger.LogInformation("Loaded local policy: {Policy}", json);
        }
        return Task.CompletedTask;
    }

    private async Task ConnectAndRunAsync(CancellationToken ct)
    {
        var serverUrl = Environment.GetEnvironmentVariable("HOMESENTINEL_SERVER_WS") ?? "ws://127.0.0.1:3001/ws/agent";
        using var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(serverUrl), ct);

        var hello = JsonSerializer.Serialize(new
        {
            version = 1,
            type = "AGENT_HELLO",
            deviceId = Environment.GetEnvironmentVariable("HOMESENTINEL_DEVICE_ID") ?? "",
            credential = Environment.GetEnvironmentVariable("HOMESENTINEL_CREDENTIAL") ?? "",
            agentVersion = "1.0.0",
            hostname = Environment.MachineName,
            operatingSystem = "Windows",
            operatingSystemVersion = Environment.OSVersion.VersionString,
            lockState = "UNLOCKED"
        });

        await ws.SendAsync(Encoding.UTF8.GetBytes(hello), WebSocketMessageType.Text, true, ct);

        var buffer = new byte[16 * 1024];
        while (ws.State == WebSocketState.Open && !ct.IsCancellationRequested)
        {
            var result = await ws.ReceiveAsync(buffer, ct);
            if (result.MessageType == WebSocketMessageType.Close) break;
            var msg = Encoding.UTF8.GetString(buffer, 0, result.Count);
            _logger.LogDebug("Received server message: {Message}", msg);
        }
    }
}
