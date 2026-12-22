import { RequestHandler } from "express";
import { ApiResponse } from "../../shared/api";

// Production orders data - empty array, no mock data
let orders: any[] = [];

// Get all orders (or user-specific orders based on query)
export const getOrders: RequestHandler = async (req, res) => {
  try {
    const { userId, userPhone } = req.query;

    let filteredOrders = orders;

    // Filter orders for specific user if requested
    if (userId) {
      filteredOrders = orders.filter((order) => order.userId === userId);
    } else if (userPhone) {
      filteredOrders = orders.filter(
        (order) => order.customerPhone === userPhone,
      );
    }

    const response: ApiResponse = {
      success: true,
      data: filteredOrders,
    };
    res.json(response);
  } catch (error) {
    console.error("Get orders error:", error);
    const response: ApiResponse = {
      success: false,
      error: "Failed to fetch orders",
    };
    res.status(500).json(response);
  }
};

// Create new order
export const createOrder: RequestHandler = async (req, res) => {
  try {
    const {
      packages,
      recipientNumber,
      totalAmount,
      userId,
      customerName,
      customerPhone,
    } = req.body;

    // Generate order ID
    const orderId = `ORD-${String(orders.length + 1).padStart(3, "0")}`;

    // Create orders for each package
    const newOrders = packages.map((packageId: string, index: number) => {
      // Mock package data - in real app, fetch from database
      const packageMap: any = {
        "mtn-1gb": {
          name: "MTN 1GB",
          size: "1GB",
          network: "mtn",
          price: 5.0,
        },
        "mtn-2gb": {
          name: "MTN 2GB",
          size: "2GB",
          network: "mtn",
          price: 8.0,
        },
        "telecel-1gb": {
          name: "Telecel 1GB",
          size: "1GB",
          network: "telecel",
          price: 4.0,
        },
        "telecel-2gb": {
          name: "Telecel 2GB",
          size: "2GB",
          network: "telecel",
          price: 7.0,
        },
        "at-1gb": {
          name: "AirtelTigo 1GB",
          size: "1GB",
          network: "at",
          price: 4.5,
        },
        "at-3gb": {
          name: "AirtelTigo 3GB",
          size: "3GB",
          network: "at",
          price: 10.0,
        },
      };

      const packageInfo = packageMap[packageId] || {
        name: "Unknown Package",
        size: "1GB",
        network: "mtn",
        price: 5.0,
      };

      return {
        id: `${orderId}-${index + 1}`,
        userId: userId || "unknown",
        customerName: customerName || "Unknown Customer",
        customerPhone: customerPhone || "0000000000",
        network: packageInfo.network,
        packageName: packageInfo.name,
        packageSize: packageInfo.size,
        amount: packageInfo.price,
        status: "pending",
        createdAt: new Date().toISOString(),
        phoneNumber: recipientNumber,
      };
    });

    // Add to orders array
    orders.push(...newOrders);

    const response: ApiResponse = {
      success: true,
      data: newOrders,
      message: "Orders created successfully",
    };
    res.json(response);
  } catch (error) {
    console.error("Create order error:", error);
    const response: ApiResponse = {
      success: false,
      error: "Failed to create order",
    };
    res.status(500).json(response);
  }
};

// Approve order
export const approveOrder: RequestHandler = async (req, res) => {
  try {
    const { orderId } = req.params;

    const orderIndex = orders.findIndex((order) => order.id === orderId);
    if (orderIndex === -1) {
      const response: ApiResponse = {
        success: false,
        error: "Order not found",
      };
      return res.status(404).json(response);
    }

    // Update order status
    orders[orderIndex].status = "completed";

    const response: ApiResponse = {
      success: true,
      data: orders[orderIndex],
      message: "Order approved successfully",
    };
    res.json(response);
  } catch (error) {
    console.error("Approve order error:", error);
    const response: ApiResponse = {
      success: false,
      error: "Failed to approve order",
    };
    res.status(500).json(response);
  }
};

// Reject order and process refund
export const rejectOrder: RequestHandler = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { reason } = req.body;

    if (!reason) {
      const response: ApiResponse = {
        success: false,
        error: "Rejection reason is required",
      };
      return res.status(400).json(response);
    }

    const orderIndex = orders.findIndex((order) => order.id === orderId);
    if (orderIndex === -1) {
      const response: ApiResponse = {
        success: false,
        error: "Order not found",
      };
      return res.status(404).json(response);
    }

    const order = orders[orderIndex];

    // Update order status
    orders[orderIndex].status = "rejected";
    orders[orderIndex].rejectionReason = reason;
    orders[orderIndex].rejectedAt = new Date().toISOString();

    // Process refund
    await processRefund(order);

    const response: ApiResponse = {
      success: true,
      data: orders[orderIndex],
      message: "Order rejected and refund processed successfully",
    };
    res.json(response);
  } catch (error) {
    console.error("Reject order error:", error);
    const response: ApiResponse = {
      success: false,
      error: "Failed to reject order",
    };
    res.status(500).json(response);
  }
};

// Process refund for rejected order
async function processRefund(order: any) {
  try {
    // In a real application, this would:
    // 1. Call payment gateway to process refund
    // 2. Update customer wallet balance in database
    // 3. Create transaction record
    // 4. Send notification to customer

    console.log(
      `Processing refund of GHS ${order.amount} for order ${order.id} to customer ${order.customerPhone}`,
    );

    // Mock refund processing delay
    await new Promise((resolve) => setTimeout(resolve, 1000));

    // Here you would typically:
    // - Call MoMo API to refund money
    // - Update customer wallet balance
    // - Create transaction record
    // - Send SMS notification

    return {
      success: true,
      refundAmount: order.amount,
      refundId: `REF-${Date.now()}`,
      processedAt: new Date().toISOString(),
    };
  } catch (error) {
    console.error("Refund processing error:", error);
    throw new Error("Failed to process refund");
  }
}

// Get orders by status
export const getOrdersByStatus: RequestHandler = async (req, res) => {
  try {
    const { status } = req.params;
    const filteredOrders = orders.filter((order) => order.status === status);

    const response: ApiResponse = {
      success: true,
      data: filteredOrders,
    };
    res.json(response);
  } catch (error) {
    console.error("Get orders by status error:", error);
    const response: ApiResponse = {
      success: false,
      error: "Failed to fetch orders",
    };
    res.status(500).json(response);
  }
};

// Get orders by network
export const getOrdersByNetwork: RequestHandler = async (req, res) => {
  try {
    const { network } = req.params;
    const filteredOrders = orders.filter((order) => order.network === network);

    const response: ApiResponse = {
      success: true,
      data: filteredOrders,
    };
    res.json(response);
  } catch (error) {
    console.error("Get orders by network error:", error);
    const response: ApiResponse = {
      success: false,
      error: "Failed to fetch orders",
    };
    res.status(500).json(response);
  }
};

// Get pending orders grouped by network
export const getPendingOrdersByNetwork = async (req: any, res: any) => {
  try {
    // Group pending orders by network
    const pendingOrders = orders.filter((order) => order.status === "pending");

    const ordersByNetwork = pendingOrders.reduce((acc: any, order) => {
      const network = order.network;
      if (!acc[network]) {
        acc[network] = 0;
      }
      acc[network]++;
      return acc;
    }, {});

    // Ensure all networks are represented
    const networks = ["mtn", "telecel", "at", "afa"];
    const result = networks.reduce((acc: any, network) => {
      acc[network] = ordersByNetwork[network] || 0;
      return acc;
    }, {});

    console.log("📊 Pending orders by network:", result);

    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error("Error getting pending orders by network:", error);
    res.status(500).json({
      success: false,
      error: "Failed to get pending orders by network",
    });
  }
};
export const autoCompleteOrder: RequestHandler = async (req, res) => {
  try {
    const { orderId } = req.params;

    const orderIndex = orders.findIndex((order) => order.id === orderId);
    if (orderIndex === -1) {
      const response: ApiResponse = {
        success: false,
        error: "Order not found",
      };
      return res.status(404).json(response);
    }

    // Update order status
    orders[orderIndex].status = "completed";
    orders[orderIndex].completedAt = new Date().toISOString();
    orders[orderIndex].autoCompleted = true;

    const response: ApiResponse = {
      success: true,
      data: orders[orderIndex],
      message: "Order auto-completed successfully",
    };
    res.json(response);
  } catch (error) {
    console.error("Auto-complete order error:", error);
    const response: ApiResponse = {
      success: false,
      error: "Failed to auto-complete order",
    };
    res.status(500).json(response);
  }
};
