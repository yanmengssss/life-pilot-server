import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

// Define a local interface for the tool, compatible with Vercel AI SDK
interface ToolDefinition {
  description?: string;
  parameters: any;
  execute: (args: any) => Promise<any>;
}

export class McpClient {
  private client: Client;
  private transport: StreamableHTTPClientTransport;
  private isConnected: boolean = false;

  constructor() {
    this.transport = new StreamableHTTPClientTransport(
      new URL(process.env.MCP_SERVER_URL!),
    );

    this.client = new Client(
      {
        name: "todoList-client",
        version: "1.0.0",
      },
      {
        capabilities: {},
      },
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
    //console.log("DEBUG: MCP Tools:", JSON.stringify(tools, null, 2));

    const toolDefinitions: Record<string, ToolDefinition> = {};

    for (const tool of tools.tools) {
      // Ensure the schema has type: "object" explicitly set
      // Some Python MCP servers return type: "None" or omit type if params are empty.
      // Vercel AI SDK strictly requires type: "object" with properties.
      let schema: any = { ...tool.inputSchema };
      if (schema.type === "None" || !schema.type) {
        schema.type = "object";
      }
      if (!schema.properties) {
        schema.properties = {};
      }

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

export class AmapMcpClient {
  private client: Client;
  private transport: SSEClientTransport;
  private isConnected: boolean = false;

  constructor() {
    const amapKey = process.env.AMAP_MCP_KEY || "";
    this.transport = new SSEClientTransport(
      new URL("https://mcp.amap.com/sse?key=" + amapKey),
    );

    this.client = new Client(
      {
        name: "amap-client",
        version: "1.0.0",
      },
      {
        capabilities: {},
      },
    );
  }

  async connect() {
    if (this.isConnected) return;
    try {
      await this.client.connect(this.transport);
      this.isConnected = true;
      //console.log("Connected to Amap MCP server");
    } catch (error) {
      console.error("Failed to connect to Amap MCP server:", error);
      throw error;
    }
  }

  async getTools(): Promise<Record<string, ToolDefinition>> {
    if (!this.isConnected) {
      await this.connect();
    }
    const tools = await this.client.listTools();
    //console.log("DEBUG: Amap MCP Tools:", JSON.stringify(tools, null, 2));

    const toolDefinitions: Record<string, ToolDefinition> = {};

    for (const tool of tools.tools) {
      let schema: any = { ...tool.inputSchema };
      if (schema.type === "None" || !schema.type) {
        schema.type = "object";
      }
      if (!schema.properties) {
        schema.properties = {};
      }

      toolDefinitions[tool.name] = {
        description: tool.description,
        parameters: schema as any,
        execute: async (args: any) => {
          try {
            const result = await this.client.callTool({
              name: tool.name,
              arguments: args,
            });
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

export const amapMcpClient = new AmapMcpClient();
amapMcpClient.connect().catch((error) => {
  console.error("Amap MCP client failed to connect on startup:", error);
});

export class XhsMcpClient {
  private client: Client;
  private transport: StdioClientTransport;
  private isConnected: boolean = false;

  constructor() {
    this.transport = new StdioClientTransport({
      command: "npx",
      args: ["xhs-mcp@0.8.7", "mcp"],
      env: {
        XHS_ENABLE_LOGGING: "true",
        PATH: process.env.PATH || "",
        APPDATA: process.env.APPDATA || "",
      },
    });

    this.client = new Client(
      {
        name: "xhs-client",
        version: "1.0.0",
      },
      {
        capabilities: {},
      },
    );
  }

  async connect() {
    if (this.isConnected) return;
    try {
      await this.client.connect(this.transport);
      this.isConnected = true;
      console.log("Connected to XHS MCP server");
    } catch (error) {
      console.error("Failed to connect to XHS MCP server:", error);
      throw error;
    }
  }

  async getTools(): Promise<Record<string, ToolDefinition>> {
    if (!this.isConnected) {
      await this.connect();
    }
    const tools = await this.client.listTools();
    //console.log("DEBUG: XHS MCP Tools:", JSON.stringify(tools, null, 2));

    const toolDefinitions: Record<string, ToolDefinition> = {};

    for (const tool of tools.tools) {
      let schema: any = { ...tool.inputSchema };
      if (schema.type === "None" || !schema.type) {
        schema.type = "object";
      }
      if (!schema.properties) {
        schema.properties = {};
      }

      toolDefinitions[tool.name] = {
        description: tool.description,
        parameters: schema as any,
        execute: async (args: any) => {
          try {
            const result = await this.client.callTool({
              name: tool.name,
              arguments: args,
            });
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

export const xhsMcpClient = new XhsMcpClient();
xhsMcpClient.connect().catch((error) => {
  console.error("XHS MCP client failed to connect on startup:", error);
});
