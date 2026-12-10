const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const multer = require("multer");

const Customer = require("../models/Customer");
const ServiceApplication = require("../models/ServiceApplication");
const adminAuth = require("../middleware/adminAuth");

const router = express.Router();

const uploadDir = path.join(process.cwd(), "uploads", "service-documents");
fs.mkdirSync(uploadDir, { recursive: true });

const serviceNames = {
  hotels: "Hotels",
  visa: "Visa Services",
  holidays: "Holiday Packages",
  umrah: "Umrah Packages",
  gamca: "GAMCA Medical",
  passport: "Passport Services",
  pcc: "PCC Services",
  baggage: "Baggage Allowance",
  "extra-baggage": "Extra Baggage",
  "web-checkin": "Web Check-in",
  taxi: "Taxi & Pickup/Drop",
  "taxi-partners": "Taxi Partners",
};

const statuses = [
  "submitted",
  "under_review",
  "need_documents",
  "approved",
  "rejected",
  "completed",
];

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const ext = {
      "image/jpeg": ".jpg",
      "image/png": ".png",
      "application/pdf": ".pdf",
    }[file.mimetype];

    if (!ext) {
      return cb(new Error("Only JPG, PNG and PDF documents are allowed"));
    }

    cb(null, `${Date.now()}-${crypto.randomBytes(12).toString("hex")}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 8 * 1024 * 1024,
    files: 5,
  },
  fileFilter: (_req, file, cb) => {
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "application/pdf",
    ];
    if (!allowedTypes.includes(file.mimetype)) {
      return cb(new Error("Only JPG, PNG and PDF documents are allowed"));
    }
    cb(null, true);
  },
});

async function customerAuth(req, res, next) {
  try {
    const header = req.headers.authorization || "";

    if (!header.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Customer login required",
      });
    }

    const decoded = jwt.verify(
      header.slice(7),
      process.env.JWT_SECRET
    );

    if (
      !decoded.customerId ||
      decoded.purpose !== "customer-account"
    ) {
      return res.status(401).json({
        success: false,
        message: "Invalid customer token",
      });
    }

    const customer = await Customer.findById(decoded.customerId);

    if (!customer || !customer.isActive) {
      return res.status(401).json({
        success: false,
        message: "Customer account not found or inactive",
      });
    }

    req.customer = customer;
    next();
  } catch (_error) {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired customer token",
    });
  }
}

// API status / endpoint information
router.get("/", (_req, res) => {
  res.json({
    success: true,
    message: "Service Applications API Ready",
    endpoints: {
      submit: "POST /api/service-applications/submit",
      myApplications: "GET /api/service-applications/my",
      adminApplications: "GET /api/service-applications/admin",
      updateStatus: "PATCH /api/service-applications/admin/:id/status",
      downloadDocument:
        "GET /api/service-applications/admin/:id/documents/:fileName",
    },
  });
});

// Customer submits a service application
router.post(
  "/submit",
  customerAuth,
  upload.array("documents", 5),
  async (req, res) => {
    try {
      const serviceKey = String(req.body.serviceKey || "")
        .trim()
        .toLowerCase();

      if (!serviceNames[serviceKey]) {
        return res.status(400).json({
          success: false,
          message: "Select a valid service",
        });
      }

      const details = String(req.body.details || "").trim();

      let formData = {};
      try {
        formData = req.body.formData
          ? JSON.parse(req.body.formData)
          : {};
      } catch (_error) {
        return res.status(400).json({
          success: false,
          message: "Invalid service form data",
        });
      }

      if (serviceKey !== "visa" && !details) {
        return res.status(400).json({
          success: false,
          message: "Application details are required",
        });
      }

      if (
        !req.customer.email ||
        !(req.customer.isEmailVerified || req.customer.isGoogleVerified)
      ) {
        return res.status(400).json({
          success: false,
          message: "Please verify your email before submitting an application",
        });
      }

      const docs = (req.files || []).map((file) => ({
        originalName: file.originalname,
        fileName: file.filename,
        mimeType: file.mimetype,
        size: file.size,
        path: `uploads/service-documents/${file.filename}`,
      }));

      const departureDate = req.body.departureDate
        ? new Date(req.body.departureDate)
        : req.body.travelDate
          ? new Date(req.body.travelDate)
          : null;

      const application = await ServiceApplication.create({
        serviceKey,
        serviceName: serviceNames[serviceKey],
        customer: req.customer._id,
        customerName: String(
          req.body.customerName || req.customer.name || ""
        ).trim(),
        email: req.customer.email,
        mobile: String(
          req.body.customerMobile || req.customer.mobile || ""
        ).trim(),
        subject: String(req.body.subject || "").trim(),
        details: details || "Visa application",
        destinationCountry: String(
          req.body.destinationCountry || ""
        ).trim(),
        formData,
        departureDate,
        returnDate: req.body.returnDate
          ? new Date(req.body.returnDate)
          : null,
        travelDate: departureDate,
        passengers: req.body.passengers
          ? Number(req.body.passengers)
          : 1,
        documents: docs,
        statusHistory: [
          {
            status: "submitted",
            remarks: "Application received",
            changedBy: "customer",
          },
        ],
      });

      return res.status(201).json({
        success: true,
        message: "Application submitted successfully",
        application: {
          applicationNumber: application.applicationNumber,
          serviceKey: application.serviceKey,
          serviceName: application.serviceName,
          status: application.status,
          createdAt: application.createdAt,
        },
      });
    } catch (error) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }
  }
);

// Customer views their own applications
router.get("/my", customerAuth, async (req, res) => {
  try {
    const applications = await ServiceApplication.find({
      customer: req.customer._id,
    })
      .select(
        "applicationNumber serviceKey serviceName subject status adminRemarks statusHistory createdAt updatedAt"
      )
      .sort({ createdAt: -1 });

    return res.json({
      success: true,
      count: applications.length,
      applications,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

// Admin views applications
router.get("/admin", adminAuth, async (req, res) => {
  try {
    const filter = {};

    if (req.query.status && statuses.includes(req.query.status)) {
      filter.status = req.query.status;
    }

    if (
      req.query.serviceKey &&
      serviceNames[req.query.serviceKey]
    ) {
      filter.serviceKey = req.query.serviceKey;
    }

    const applications = await ServiceApplication.find(filter)
      .sort({ createdAt: -1 })
      .limit(200);

    return res.json({
      success: true,
      count: applications.length,
      applications,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

// Admin downloads an uploaded document
router.get(
  "/admin/:id/documents/:fileName",
  adminAuth,
  async (req, res) => {
    try {
      const application = await ServiceApplication.findById(
        req.params.id
      ).select("documents");

      if (!application) {
        return res.status(404).json({
          success: false,
          message: "Application not found",
        });
      }

      const doc = application.documents.find(
        (item) => item.fileName === req.params.fileName
      );

      if (!doc) {
        return res.status(404).json({
          success: false,
          message: "Document not found",
        });
      }

      const absolutePath = path.join(
        uploadDir,
        path.basename(doc.fileName)
      );

      if (!fs.existsSync(absolutePath)) {
        return res.status(404).json({
          success: false,
          message: "Document file is missing",
        });
      }

      return res.download(absolutePath, doc.originalName);
    } catch (error) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }
  }
);

// Admin updates application status
router.patch(
  "/admin/:id/status",
  adminAuth,
  async (req, res) => {
    try {
      const status = String(req.body.status || "");

      if (!statuses.includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid application status",
        });
      }

      const remarks = String(req.body.remarks || "").trim();

      const application = await ServiceApplication.findById(
        req.params.id
      );

      if (!application) {
        return res.status(404).json({
          success: false,
          message: "Application not found",
        });
      }

      application.status = status;
      application.adminRemarks = remarks;
      application.statusHistory.push({
        status,
        remarks,
        changedBy: req.admin?.email || "admin",
      });

      await application.save();

      return res.json({
        success: true,
        message: "Application status updated",
        application,
      });
    } catch (error) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }
  }
);

module.exports = router;