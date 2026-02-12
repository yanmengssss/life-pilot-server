import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// Define a local interface for the tool, compatible with Vercel AI SDK
interface ToolDefinition {
    description?: string;
    parameters: any;
    execute: (args: any) => Promise<any>;
}

export class McpClient {
    private client: Client;
    private transport: StdioClientTransport;
    private isConnected: boolean = false;

    constructor() {
        this.transport = new StdioClientTransport({
            command: "node",
            args: [
                'F:\\Graduation Project\\todoList_mcp\\dist\\index.js',
            ],
        });

        this.client = new Client(
            {
                name: "todoList-client",
                version: "1.0.0",
            },
            {
                capabilities: {},
            }
        );
    }

    async connect() {
        if (this.isConnected) return;
        try {
            await this.client.connect(this.transport);
            this.isConnected = true;
            console.log("Connected to MCP server");
        } catch (error) {
            console.error("Failed to connect to MCP server:", error);
            throw error;
        }
    }

    async getTools(): Promise<Record<string, ToolDefinition>> {
        if (!this.isConnected) {
            await this.connect();
        }
        const tools = await this.client.listTools();
        console.log('DEBUG: MCP Tools:', JSON.stringify(tools, null, 2));

        const toolDefinitions: Record<string, ToolDefinition> = {};

        for (const tool of tools.tools) {
            // Ensure the schema has type: "object" explicitly set
            // MCP SDK may serialize it in a way that loses the type field
            const schema = { ...tool.inputSchema, type: "object" as const };
            toolDefinitions[tool.name] = {
                description: tool.description,
                parameters: schema as any,
                execute: async (args: any) => {
                    try {
                        const result = await this.client.callTool({
                            name: tool.name,
                            arguments: args,
                        });
                        // MCP returns { content: [{ type: 'text', text: string }] }

                        return result;
                    } catch (error) {
                        console.error(`Error executing tool ${tool.name}:`, error);
                        throw error;
                    }
                },
            };
        }

        return toolDefinitions;
    }
    async callTool(name: string, args: any) {
        if (!this.isConnected) {
            await this.connect();
        }
        return this.client.callTool({
            name,
            arguments: args,
        });
    }
}

export const mcpClient = new McpClient();
// 模块加载时立即连接 MCP 服务器，而不是等到调用时再连接
mcpClient.connect().catch((error) => {
    console.error("MCP client failed to connect on startup:", error);
});
