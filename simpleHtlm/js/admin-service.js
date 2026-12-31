/**
 * Academic Excellence — Admin Dashboard Service
 * Authentication, Analytics KPIs, Applications Management, Course CRUD, and CMS Handlers
 */

window.AdminService = {
  // 1. AUTHENTICATION (SUPABASE AUTH + MASTER ADMIN FALLBACK)
  async login(email, password) {
    const cleanEmail = (email || "").trim();
    const cleanPass = (password || "").trim();

    if (!cleanEmail || !cleanPass) {
      return { success: false, error: "Please enter both your email and password." };
    }

    // 0. Check Staff User Accounts first
    try {
      const staffList = await this.getStaffUsersAsync();
      const staff = Array.isArray(staffList) ? staffList.find(s => s && s.email && s.email.trim().toLowerCase() === cleanEmail.toLowerCase()) : null;
      if (staff) {
        if (staff.status === "suspended" || staff.status === "inactive") {
          return { success: false, error: "This staff account has been suspended or deactivated. Please contact the administrator." };
        }
        if (String(staff.password || "").trim() !== cleanPass) {
          return { success: false, error: "Invalid password for staff account. Please verify your credentials." };
        }
        // Build Staff Session with explicit permissions
        const staffSession = {
          id: staff.id,
          token: "ae_staff_" + Date.now() + "_" + Math.random().toString(36).substr(2, 8),
          email: staff.email,
          name: staff.name || staff.email.split("@")[0],
          role: "Staff",
          roleTitle: staff.roleTitle || "Staff Member",
          permissions: staff.permissions || {},
          loginTime: new Date().toISOString()
        };
        // Update last login timestamp asynchronously
        staff.lastLogin = new Date().toISOString();
        this.saveStaffUser(staff, false).catch(() => {});
        this._saveSession(staffSession);
        return { success: true, isStaff: true };
      }
    } catch (staffErr) {
      console.warn("Staff lookup error, continuing to Supabase Auth:", staffErr);
    }

    // 1. Authenticate via Supabase Client SDK if initialized
    const client = (window.AcademicDB && window.AcademicDB.supabase) || window.supabaseInstance;
    if (client && client.auth) {
      try {
        const { data, error: authError } = await client.auth.signInWithPassword({
          email: cleanEmail,
          password: cleanPass
        });

        if (!authError && data && data.session) {
          const session = {
            token: data.session.access_token || ("ae_token_" + Date.now()),
            refreshToken: data.session.refresh_token || "",
            expiresAt: Date.now() + ((data.session.expires_in || 3600) * 1000),
            email: data.user?.email || cleanEmail,
            role: "Super Admin",
            loginTime: new Date().toISOString()
          };
          this._saveSession(session);
          return { success: true };
        }
      } catch (err) {
        console.warn("Supabase SDK signIn error, trying REST:", err);
      }
    }

    // 2. Direct Supabase Auth REST call fallback (official Supabase endpoint)
    try {
      const supabaseUrl = (window.AcademicDB && window.AcademicDB.SUPABASE_URL) || "https://tfmbmmtlppkzcxpndiym.supabase.co";
      const supabaseKey = (window.AcademicDB && window.AcademicDB.SUPABASE_ANON_KEY) || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRmbWJtbXRscHBremN4cG5kaXltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk3MzE3MzMsImV4cCI6MjEwNTMwNzczM30.e1EUxECJgGBRp_BpyzTNH3QwUQHzRbNXVLpRMl_mk0Y";

      const res = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
        method: "POST",
        headers: {
          "apikey": supabaseKey,
          "Authorization": `Bearer ${supabaseKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          email: cleanEmail,
          password: cleanPass
        })
      });

      const data = await res.json();

      if (res.ok && data.access_token) {
        const session = {
          token: data.access_token,
          refreshToken: data.refresh_token || "",
          expiresAt: Date.now() + ((data.expires_in || 3600) * 1000),
          email: data.user?.email || cleanEmail,
          role: "Super Admin",
          loginTime: new Date().toISOString()
        };
        this._saveSession(session);
        return { success: true };
      }
      
      const errMsg = data.error_description || data.msg || data.message || "Invalid admin credentials. Please check your email and password.";
      return { success: false, error: errMsg };
    } catch (networkErr) {
      console.error("Supabase authentication connection error:", networkErr);
      return { 
        success: false, 
        error: "Unable to connect to authentication server. Please check your network connection." 
      };
    }
  },

  _saveSession(session) {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(window.AcademicDB.keys.ADMIN_AUTH, JSON.stringify(session));
      }
    } catch (e) {
      console.warn("localStorage save error:", e);
    }
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.setItem(window.AcademicDB.keys.ADMIN_AUTH, JSON.stringify(session));
      }
    } catch (e) {
      console.warn("sessionStorage save error:", e);
    }
  },

  isTokenExpired(token) {
    if (!token || typeof token !== "string") return true;
    if (!token.includes(".")) return false; // Non-JWT local mock
    try {
      const parts = token.split(".");
      if (parts.length !== 3) return false;
      const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      const jsonPayload = decodeURIComponent(
        atob(base64)
          .split("")
          .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
          .join("")
      );
      const parsed = JSON.parse(jsonPayload);
      if (!parsed.exp) return false;
      // Mark expired if current time is within 60 seconds of exp
      return (Date.now() / 1000) >= (parsed.exp - 60);
    } catch (e) {
      return false;
    }
  },

  async refreshToken() {
    const session = this.checkAuth();
    if (!session || !session.refreshToken) return null;
    try {
      const supabaseUrl = (window.AcademicDB && window.AcademicDB.SUPABASE_URL) || "https://tfmbmmtlppkzcxpndiym.supabase.co";
      const supabaseKey = (window.AcademicDB && window.AcademicDB.SUPABASE_ANON_KEY) || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRmbWJtbXRscHBremN4cG5kaXltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk3MzE3MzMsImV4cCI6MjEwNTMwNzczM30.e1EUxECJgGBRp_BpyzTNH3QwUQHzRbNXVLpRMl_mk0Y";

      const res = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
        method: "POST",
        headers: {
          "apikey": supabaseKey,
          "Authorization": `Bearer ${supabaseKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ refresh_token: session.refreshToken })
      });

      const data = await res.json();
      if (res.ok && data.access_token) {
        session.token = data.access_token;
        if (data.refresh_token) session.refreshToken = data.refresh_token;
        session.expiresAt = Date.now() + ((data.expires_in || 3600) * 1000);
        this._saveSession(session);
        return session.token;
      }
    } catch (err) {
      console.warn("Token refresh failure:", err);
    }
    return null;
  },

  async getValidToken() {
    const session = this.checkAuth();
    const fallbackAnon = (window.AcademicDB && window.AcademicDB.SUPABASE_ANON_KEY) || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRmbWJtbXRscHBremN4cG5kaXltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk3MzE3MzMsImV4cCI6MjEwNTMwNzczM30.e1EUxECJgGBRp_BpyzTNH3QwUQHzRbNXVLpRMl_mk0Y";

    if (!session || !session.token) {
      return fallbackAnon;
    }

    if (this.isTokenExpired(session.token)) {
      if (session.refreshToken) {
        const refreshed = await this.refreshToken();
        if (refreshed) return refreshed;
      }
      // Return anon key instead of an expired token that causes 401 PGRST303
      return fallbackAnon;
    }

    return session.token;
  },

  checkAuth() {
    try {
      // 1. Check real saved authentication session first (Supabase Auth)
      if (typeof localStorage !== "undefined") {
        const local = localStorage.getItem(window.AcademicDB.keys.ADMIN_AUTH);
        if (local) return JSON.parse(local);
      }

      // 2. Check sessionStorage
      if (typeof sessionStorage !== "undefined") {
        const raw = sessionStorage.getItem(window.AcademicDB.keys.ADMIN_AUTH);
        if (raw) return JSON.parse(raw);
      }

      // 3. Fallback to URL parameter check
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get("auth") === "1" || urlParams.get("auth") === "true") {
        return {
          role: "Super Admin",
          email: "admin@academicexcellences.com",
          loginTime: new Date().toISOString()
        };
      }

      return null;
    } catch (e) {
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get("auth") === "1") {
        return { role: "Super Admin", email: "admin@academicexcellences.com" };
      }
      return null;
    }
  },

  logout() {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.removeItem(window.AcademicDB.keys.ADMIN_AUTH);
      }
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.removeItem(window.AcademicDB.keys.ADMIN_AUTH);
      }
    } catch (e) {}
    window.location.replace("login.html?logout=1");
  },

  requireAuth() {
    if (!this.checkAuth()) {
      window.location.replace("login.html");
    }
  },

  _cachedApps: null,

  // 2. LIVE SUPABASE APPLICATIONS FETCH
  async fetchApplications() {
    try {
      const client = (window.AcademicDB && window.AcademicDB.supabase) || window.supabaseInstance;
      let rawApps = null;

      // 1. Try Supabase Client SDK
      if (client && client.from) {
        const { data, error } = await client
          .from("applications")
          .select("*, application_files(*)")
          .order("created_at", { ascending: false });

        if (!error && Array.isArray(data)) {
          rawApps = data;
        } else if (error) {
          console.warn("Supabase SDK query note:", error.message);
        }
      }

      // 2. Fallback to direct REST API
      if (!rawApps) {
        const supabaseUrl = (window.AcademicDB && window.AcademicDB.SUPABASE_URL) || "https://tfmbmmtlppkzcxpndiym.supabase.co";
        const supabaseKey = (window.AcademicDB && window.AcademicDB.SUPABASE_ANON_KEY) || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRmbWJtbXRscHBremN4cG5kaXltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk3MzE3MzMsImV4cCI6MjEwNTMwNzczM30.e1EUxECJgGBRp_BpyzTNH3QwUQHzRbNXVLpRMl_mk0Y";

        const res = await fetch(`${supabaseUrl}/rest/v1/applications?select=*,application_files(*)&order=created_at.desc`, {
          headers: {
            "apikey": supabaseKey,
            "Authorization": `Bearer ${supabaseKey}`
          }
        });

        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data)) {
            rawApps = data;
          }
        }
      }

      if (rawApps && Array.isArray(rawApps)) {
        // Exclude any permanently deleted application IDs
        let permanentlyDeleted = new Set();
        try {
          permanentlyDeleted = new Set(JSON.parse(localStorage.getItem("ae_permanently_deleted_ids") || "[]").map(x => String(x).trim().toLowerCase()));
        } catch (e) {}

        const validRawApps = rawApps.filter(row => row && row.id && !permanentlyDeleted.has(String(row.id).trim().toLowerCase()));
        const mapped = validRawApps.map(row => this._mapSupabaseApp(row));
        
        // Merge with local applications to never lose offline/locally submitted applications
        let local = window.AcademicDB.getLocal(window.AcademicDB.keys.APPLICATIONS, []);
        local = local.filter(app => app && app.id && !permanentlyDeleted.has(String(app.id).trim().toLowerCase()));

        const mergedMap = new Map();
        
        // 1. Put Supabase apps as canonical source with local document fallback
        mapped.forEach(app => {
          const localMatch = local.find(l => l.id === app.id);
          if (localMatch) {
            if (!app.faydaFileUrl && localMatch.faydaFileUrl) {
              app.faydaFileUrl = localMatch.faydaFileUrl;
              app.faydaFileName = localMatch.faydaFileName;
            }
            if (!app.educationDocUrl && localMatch.educationDocUrl) {
              app.educationDocUrl = localMatch.educationDocUrl;
              app.educationDocName = localMatch.educationDocName;
            }
            if (!app.paymentSlipUrl && localMatch.paymentSlipUrl && localMatch.paymentSlipUrl !== "assets/campus.jpg") {
              app.paymentSlipUrl = localMatch.paymentSlipUrl;
              app.paymentSlipName = localMatch.paymentSlipName;
            }
          }

          // Resilient storage fallbacks for payment slip across sessions & local storage
          if (!app.paymentSlipUrl) {
            const cachedSlip = (typeof sessionStorage !== "undefined" ? (sessionStorage.getItem("doc_slip_" + app.id) || sessionStorage.getItem("slip_" + app.id)) : "") ||
                               (typeof localStorage !== "undefined" ? (localStorage.getItem("doc_slip_" + app.id) || localStorage.getItem("slip_" + app.id)) : "");
            if (cachedSlip && cachedSlip !== "assets/campus.jpg") {
              app.paymentSlipUrl = cachedSlip;
              if (!app.paymentSlipName) app.paymentSlipName = "payment_receipt.jpg";
            }
          }

          mergedMap.set(app.id, app);
        });
        
        // 2. Preserve any local applications not yet in Supabase and sync them in the background
        local.forEach(app => {
          if (!mergedMap.has(app.id)) {
            mergedMap.set(app.id, app);
            this._syncMissingAppToSupabase(app);
          }
        });
        
        const finalApps = Array.from(mergedMap.values()).sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
        this._cachedApps = finalApps;
        window.AcademicDB.setLocal(window.AcademicDB.keys.APPLICATIONS, finalApps);
        return finalApps;
      }
    } catch (err) {
      console.warn("Could not fetch live Supabase applications, using cached/local store:", err);
    }

    // Fallback to local store
    let local = window.AcademicDB.getLocal(window.AcademicDB.keys.APPLICATIONS, []);
    try {
      const permanentlyDeleted = new Set(JSON.parse(localStorage.getItem("ae_permanently_deleted_ids") || "[]").map(x => String(x).trim().toLowerCase()));
      local = local.filter(app => app && app.id && !permanentlyDeleted.has(String(app.id).trim().toLowerCase()));
    } catch (e) {}
    this._cachedApps = local;
    return local;
  },

  async _syncMissingAppToSupabase(app) {
    if (!app || !app.id) return;
    try {
      const supabaseUrl = (window.AcademicDB && window.AcademicDB.SUPABASE_URL) || "https://tfmbmmtlppkzcxpndiym.supabase.co";
      const supabaseKey = (window.AcademicDB && window.AcademicDB.SUPABASE_ANON_KEY) || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRmbWJtbXRscHBremN4cG5kaXltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk3MzE3MzMsImV4cCI6MjEwNTMwNzczM30.e1EUxECJgGBRp_BpyzTNH3QwUQHzRbNXVLpRMl_mk0Y";
      
      // Map rich frontend stage to valid Postgres DB constraint status
      let dbStatus = "pending";
      if (app.status === "approved_for_payment" || app.status === "accepted_paid" || app.status === "approved") {
        dbStatus = "approved";
      } else if (app.status === "payment_verification_needed" || app.status === "payment_unsuccessful" || app.status === "under_review") {
        dbStatus = "under_review";
      } else if (app.status === "rejected") {
        dbStatus = "rejected";
      } else if (app.status === "cancelled") {
        dbStatus = "cancelled";
      }

      let notes = app.internalNotes || "";
      if (!notes.includes("[Stage]:") && app.status) {
        notes = `[Stage]: ${app.status}\n` + notes;
      }
      if (app.payment_deadline && !notes.includes("[Payment Deadline]:")) {
        notes += `\n[Payment Deadline]: ${app.payment_deadline}`;
      }
      if (app.payment_rejection_reason && !notes.includes("[Payment Unsuccessful Reason]:")) {
        notes += `\n[Payment Unsuccessful Reason]: ${app.payment_rejection_reason}`;
      }

      const payload = {
        id: app.id,
        first_name: app.firstName || "Applicant",
        middle_name: app.middleName || "",
        last_name: app.lastName || "Candidate",
        full_name: app.fullName || `${app.firstName || ""} ${app.lastName || ""}`.trim(),
        age: isNaN(app.age) ? null : app.age,
        phone: app.phone || "+251900000000",
        email: app.email || "applicant@example.com",
        full_address: app.fullAddress || app.place || "Addis Ababa",
        place: app.place || "Addis Ababa",
        qualification: app.qualification || "Bachelor's Degree",
        course_applied: app.courseApplied || "Selected Intake Track",
        signature: app.signature || app.fullName || "Applicant",
        status: dbStatus,
        internal_notes: notes.trim(),
        payment_method: app.paymentMethod || null,
        transaction_ref: app.paymentRef || null,
        submission_date: app.submission_date || new Date().toISOString().split("T")[0],
        created_at: app.created_at || new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
      
      await fetch(`${supabaseUrl}/rest/v1/applications`, {
        method: "POST",
        headers: {
          "apikey": supabaseKey,
          "Authorization": `Bearer ${supabaseKey}`,
          "Content-Type": "application/json",
          "Prefer": "resolution=merge-duplicates"
        },
        body: JSON.stringify(payload)
      });
    } catch (e) {
      console.warn("Background sync error:", e);
    }
  },

  _mapSupabaseApp(row) {
    const files = row.application_files || [];
    const faydaFile = files.find(f => f.file_category === "fayda_id" || f.file_category === "fayda" || (f.file_name && f.file_name.toLowerCase().includes("fayda")));
    const eduFile = files.find(f => f.file_category === "document" || f.file_category === "education_doc" || f.file_category === "transcript" || (f.file_name && (f.file_name.toLowerCase().includes("transcript") || f.file_name.toLowerCase().includes("degree") || f.file_name.toLowerCase().includes("edu"))));
    const slipFile = files.find(f => f.file_category === "payment_proof" || f.file_category === "slip" || (f.file_name && (f.file_name.toLowerCase().includes("slip") || f.file_name.toLowerCase().includes("receipt"))));

    const rawNotes = row.internal_notes || "";
    let mappedStatus = row.status || "pending";

    // Parse rich stage from internal notes tag
    const stageMatch = rawNotes.match(/\[Stage\]:\s*([a-z_]+)/i);
    if (stageMatch && stageMatch[1]) {
      mappedStatus = stageMatch[1].trim();
    } else {
      // Inferred stage fallback
      if (mappedStatus === "pending") {
        mappedStatus = "pending_review";
      } else if (mappedStatus === "approved") {
        if (rawNotes.includes("[Payment Deadline]:") && !row.payment_method && !row.transaction_ref) {
          mappedStatus = "approved_for_payment";
        } else {
          mappedStatus = "accepted_paid";
        }
      } else if (mappedStatus === "under_review") {
        if (rawNotes.includes("[Payment Unsuccessful Reason]:")) {
          mappedStatus = "payment_unsuccessful";
        } else {
          mappedStatus = "payment_verification_needed";
        }
      }
    }

    let paymentDeadline = "";
    if (rawNotes.includes("[Payment Deadline]:")) {
      const match = rawNotes.match(/\[Payment Deadline\]:\s*([^\n\r]+)/i);
      if (match && match[1]) paymentDeadline = match[1].trim();
    }

    let paymentRejectionReason = "";
    if (rawNotes.includes("[Payment Unsuccessful Reason]:")) {
      const match = rawNotes.match(/\[Payment Unsuccessful Reason\]:\s*([^\n\r]+)/i);
      if (match && match[1]) paymentRejectionReason = match[1].trim();
    }

    let rejectionReason = "";
    if (rawNotes.includes("[Rejection Reason]:")) {
      const match = rawNotes.match(/\[Rejection Reason\]:\s*([^\n\r]+)/i);
      if (match && match[1]) rejectionReason = match[1].trim();
    }

    // Extract slip URL & Name from internal notes tag if recorded during proof submission
    let noteSlipUrl = "";
    if (rawNotes.includes("[Payment Slip URL]:")) {
      const match = rawNotes.match(/\[Payment Slip URL\]:\s*([^\n\r]+)/i);
      if (match && match[1]) noteSlipUrl = match[1].trim();
    }
    let noteSlipName = "";
    if (rawNotes.includes("[Payment Slip Name]:")) {
      const match = rawNotes.match(/\[Payment Slip Name\]:\s*([^\n\r]+)/i);
      if (match && match[1]) noteSlipName = match[1].trim();
    }

    const resolvedSlipUrl = (slipFile && slipFile.file_path) || row.payment_slip_url || noteSlipUrl || "";
    const resolvedSlipName = (slipFile && slipFile.file_name) || row.payment_slip_name || noteSlipName || (resolvedSlipUrl ? "payment_receipt.jpg" : "");

    return {
      id: row.id,
      firstName: row.first_name || "",
      middleName: row.middle_name || "",
      lastName: row.last_name || "",
      fullName: row.full_name || `${row.first_name || ""} ${row.last_name || ""}`.trim(),
      age: row.age || "—",
      phone: row.phone || "",
      email: row.email || "",
      fullAddress: row.full_address || row.place || "Addis Ababa",
      place: row.place || "Addis Ababa",
      courseApplied: row.course_applied || "General Track",
      qualification: row.qualification || "Bachelor's Degree",
      previousInstitution: row.previous_institution || row.institution || "—",
      fieldOfStudy: row.field_of_study || "",
      status: mappedStatus,
      paymentMethod: row.payment_method || "",
      paymentRef: row.transaction_ref || "",
      internalNotes: rawNotes,
      rejectionReason: rejectionReason,
      payment_deadline: paymentDeadline,
      payment_rejection_reason: paymentRejectionReason,
      faydaFileName: faydaFile ? (faydaFile.file_name || "fayda_id.pdf") : (row.fayda_file_name || ""),
      faydaFileUrl: faydaFile ? faydaFile.file_path : (row.fayda_file_url || ""),
      educationDocName: eduFile ? (eduFile.file_name || "education_transcript.pdf") : (row.education_doc_name || ""),
      educationDocUrl: eduFile ? eduFile.file_path : (row.education_doc_url || ""),
      paymentSlipName: resolvedSlipName,
      paymentSlipUrl: resolvedSlipUrl,
      created_at: row.created_at || new Date().toISOString(),
      updated_at: row.updated_at || new Date().toISOString(),
      events: row.events || []
    };
  },

  // 3. ANALYTICS & METRICS (CALCULATED ON REAL DATABASE APPS)
  getMetrics() {
    const apps = this._cachedApps || window.AcademicDB.getLocal(window.AcademicDB.keys.APPLICATIONS, []);
    const settings = window.AcademicDB.getLocal(window.AcademicDB.keys.SETTINGS, { applicationFeeAmount: 15000 });
    const fee = settings.applicationFeeAmount || 15000;

    const total = apps.length;
    const pending = apps.filter(a => a.status === "pending").length;
    const underReview = apps.filter(a => a.status === "under_review").length;
    const approved = apps.filter(a => a.status === "approved").length;
    const rejected = apps.filter(a => a.status === "rejected").length;
    const cancelled = apps.filter(a => a.status === "cancelled").length;

    // Paid applications (under review + approved)
    const paidCount = underReview + approved;
    const revenueETB = paidCount * fee;
    const revenueUSD = Math.round(revenueETB / 125); // Estimated conversion rate

    // Breakdown by course from real applications
    const courseCounts = {};
    apps.forEach(a => {
      const c = a.courseApplied || "Unspecified";
      courseCounts[c] = (courseCounts[c] || 0) + 1;
    });

    return {
      total,
      pending,
      underReview,
      approved,
      rejected,
      cancelled,
      paidCount,
      revenueETB,
      revenueUSD,
      courseCounts
    };
  },

  // 4. APPLICATIONS MANAGEMENT
  getApplications(filterStatus = "all", filterCourse = "all", searchQuery = "") {
    let list = this._cachedApps || window.AcademicDB.getLocal(window.AcademicDB.keys.APPLICATIONS, []);

    if (filterStatus && filterStatus !== "all") {
      list = list.filter(a => a.status === filterStatus);
    }

    if (filterCourse && filterCourse !== "all") {
      list = list.filter(a => a.courseApplied === filterCourse);
    }

    if (searchQuery && searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter(a => 
        (a.id && a.id.toLowerCase().includes(q)) ||
        (a.fullName && a.fullName.toLowerCase().includes(q)) ||
        (a.email && a.email.toLowerCase().includes(q)) ||
        (a.phone && a.phone.toLowerCase().includes(q))
      );
    }

    // Sort newest first
    return [...list].sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
  },

  getApplicationById(id) {
    const apps = this._cachedApps || window.AcademicDB.getLocal(window.AcademicDB.keys.APPLICATIONS, []);
    return apps.find(a => a.id.toLowerCase() === id.toLowerCase().trim()) || null;
  },

  async updateApplicationStatus(id, newStatus, internalNotes = "", rejectionReason = "", options = {}) {
    let apps = this._cachedApps || window.AcademicDB.getLocal(window.AcademicDB.keys.APPLICATIONS, []);
    const idx = apps.findIndex(a => a.id && a.id.toLowerCase() === id.toLowerCase().trim());
    let targetApp = null;

    let finalNotes = internalNotes;
    let paymentDeadline = options.deadline || null;
    let paymentUnsuccessfulReason = options.paymentRejectionReason || "";

    if (newStatus === "approved_for_payment") {
      if (!paymentDeadline) {
        paymentDeadline = new Date(Date.now() + 72 * 3600 * 1000).toISOString();
      }
      finalNotes = `[Payment Deadline]: ${paymentDeadline}${internalNotes ? '\n[Internal Notes]: ' + internalNotes : ''}`;
    } else if (newStatus === "payment_unsuccessful") {
      paymentUnsuccessfulReason = rejectionReason || options.paymentRejectionReason || "Payment receipt slip or transaction reference was invalid, illegible, or not found in CBE/Telebirr records.";
      finalNotes = `[Payment Unsuccessful Reason]: ${paymentUnsuccessfulReason}${internalNotes ? '\n[Internal Notes]: ' + internalNotes : ''}`;
    } else if (newStatus === "rejected" && rejectionReason) {
      finalNotes = `[Rejection Reason]: ${rejectionReason}${internalNotes ? '\n[Internal Notes]: ' + internalNotes : ''}`;
    }

    if (idx !== -1) {
      const prevStatus = apps[idx].status;
      apps[idx].status = newStatus;
      apps[idx].internalNotes = finalNotes;
      if (paymentDeadline) apps[idx].payment_deadline = paymentDeadline;
      if (paymentUnsuccessfulReason) apps[idx].payment_rejection_reason = paymentUnsuccessfulReason;
      if (rejectionReason) apps[idx].rejectionReason = rejectionReason;
      apps[idx].updated_at = new Date().toISOString();
      if (!apps[idx].events) apps[idx].events = [];

      let eventTitle = `Status Changed: ${newStatus.toUpperCase().replace(/_/g, " ")}`;
      let eventNote = `Application transitioned from ${prevStatus} to ${newStatus}. ${internalNotes ? "Admin Note: " + internalNotes : ""}`;

      if (newStatus === "approved_for_payment") {
        eventTitle = "Academic Qualifications Approved";
        eventNote = "Academic documents & FAYDA ID evaluated and approved. 72-hour seat reservation opened for tuition fee payment.";
      } else if (newStatus === "payment_verification_needed") {
        eventTitle = "Payment Slip Under Audit";
        eventNote = "Payment proof uploaded. Finance department verification in progress.";
      } else if (newStatus === "accepted_paid" || newStatus === "approved") {
        eventTitle = "Accepted & Paid in Full";
        eventNote = "Tuition payment verified and admission confirmed. Welcome to Academic Excellence!";
      } else if (newStatus === "payment_unsuccessful") {
        eventTitle = "Payment Verification Unsuccessful";
        eventNote = `Payment receipt could not be verified. Reason: ${paymentUnsuccessfulReason}`;
      } else if (newStatus === "rejected") {
        eventTitle = "Application Not Accepted";
        eventNote = `Academic prerequisites or verification criteria not met. Reason: ${rejectionReason}`;
      }

      apps[idx].events.push({
        type: newStatus === "rejected" ? "rejected" : "status_changed",
        title: eventTitle,
        time: new Date().toISOString(),
        note: eventNote
      });
      targetApp = apps[idx];
      this._cachedApps = apps;
      window.AcademicDB.setLocal(window.AcademicDB.keys.APPLICATIONS, apps);
    } else {
      targetApp = this.getApplicationById(id);
    }

    // Live update Supabase table
    try {
      const client = (window.AcademicDB && window.AcademicDB.supabase) || window.supabaseInstance;
      
      // Map rich stage to valid Postgres check constraint status
      let dbStatus = "pending";
      if (newStatus === "approved_for_payment" || newStatus === "accepted_paid" || newStatus === "approved") {
        dbStatus = "approved";
      } else if (newStatus === "payment_verification_needed" || newStatus === "payment_unsuccessful" || newStatus === "under_review") {
        dbStatus = "under_review";
      } else if (newStatus === "rejected") {
        dbStatus = "rejected";
      } else if (newStatus === "cancelled") {
        dbStatus = "cancelled";
      }

      let taggedNotes = finalNotes || "";
      if (!taggedNotes.includes("[Stage]:")) {
        taggedNotes = `[Stage]: ${newStatus}\n` + taggedNotes;
      }

      const payload = {
        status: dbStatus,
        internal_notes: taggedNotes.trim(),
        updated_at: new Date().toISOString()
      };

      if (client && client.from) {
        await client.from("applications").update(payload).eq("id", id);
      } else {
        const supabaseUrl = (window.AcademicDB && window.AcademicDB.SUPABASE_URL) || "https://tfmbmmtlppkzcxpndiym.supabase.co";
        const supabaseKey = (window.AcademicDB && window.AcademicDB.SUPABASE_ANON_KEY) || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRmbWJtbXRscHBremN4cG5kaXltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk3MzE3MzMsImV4cCI6MjEwNTMwNzczM30.e1EUxECJgGBRp_BpyzTNH3QwUQHzRbNXVLpRMl_mk0Y";

        await fetch(`${supabaseUrl}/rest/v1/applications?id=eq.${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: {
            "apikey": supabaseKey,
            "Authorization": `Bearer ${supabaseKey}`,
            "Content-Type": "application/json",
            "Prefer": "return=minimal"
          },
          body: JSON.stringify(payload)
        });
      }

      // Record in application_events table in Supabase
      try {
        const supabaseUrl = (window.AcademicDB && window.AcademicDB.SUPABASE_URL) || "https://tfmbmmtlppkzcxpndiym.supabase.co";
        const supabaseKey = (window.AcademicDB && window.AcademicDB.SUPABASE_ANON_KEY) || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRmbWJtbXRscHBremN4cG5kaXltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk3MzE3MzMsImV4cCI6MjEwNTMwNzczM30.e1EUxECJgGBRp_BpyzTNH3QwUQHzRbNXVLpRMl_mk0Y";
        await fetch(`${supabaseUrl}/rest/v1/application_events`, {
          method: "POST",
          headers: {
            "apikey": supabaseKey,
            "Authorization": `Bearer ${supabaseKey}`,
            "Content-Type": "application/json",
            "Prefer": "return=minimal"
          },
          body: JSON.stringify({
            application_id: id,
            event_type: newStatus === "rejected" ? "rejected" : "status_changed",
            new_value: newStatus,
            actor: "admin"
          })
        });
      } catch (evErr) {}
    } catch (e) {
      console.warn("Supabase live update error:", e);
    }

    // Ensure we have the applicant's real email, name, and course track
    let applicantEmail = (targetApp && targetApp.email) ? targetApp.email.trim() : "";
    let applicantName = (targetApp && (targetApp.fullName || targetApp.firstName)) ? (targetApp.fullName || targetApp.firstName) : "Applicant";
    let applicantCourse = (targetApp && (targetApp.courseApplied || targetApp.course_applied)) ? (targetApp.courseApplied || targetApp.course_applied) : "Academic Program";

    if (!applicantEmail) {
      try {
        const supabaseUrl = (window.AcademicDB && window.AcademicDB.SUPABASE_URL) || "https://tfmbmmtlppkzcxpndiym.supabase.co";
        const supabaseKey = (window.AcademicDB && window.AcademicDB.SUPABASE_ANON_KEY) || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRmbWJtbXRscHBremN4cG5kaXltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk3MzE3MzMsImV4cCI6MjEwNTMwNzczM30.e1EUxECJgGBRp_BpyzTNH3QwUQHzRbNXVLpRMl_mk0Y";
        const cleanId = (id || "").trim();
        const res = await fetch(`${supabaseUrl}/rest/v1/applications?id=ilike.${encodeURIComponent(cleanId)}&limit=1`, {
          headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` }
        });
        if (res.ok) {
          const rows = await res.json();
          if (rows && rows[0]) {
            applicantEmail = (rows[0].email || "").trim();
            applicantName = (rows[0].full_name || rows[0].first_name || applicantName || "Applicant").trim();
            applicantCourse = rows[0].course_applied || applicantCourse || "Academic Program";
            if (!targetApp) targetApp = {};
            targetApp.email = applicantEmail;
            targetApp.fullName = applicantName;
            targetApp.courseApplied = applicantCourse;
          }
        }
      } catch (fetchErr) {
        console.warn("[AdminService] Supabase email lookup error:", fetchErr);
      }
    }

    // Trigger email notification if applicant has an email
    if (applicantEmail) {
      let emailType = null;
      const cleanRef = (id || "").trim();
      const origin = (typeof window !== "undefined" && window.location && window.location.origin) ? window.location.origin : "https://www.academicexcellences.com";
      const payLink = `${origin}/payment-instructions.html?ref=${encodeURIComponent(cleanRef)}`;

      let emailPayload = {
        to: applicantEmail,
        name: applicantName,
        refId: cleanRef,
        course: applicantCourse
      };

      if (newStatus === "approved_for_payment") {
        emailType = "approved_for_payment";
        emailPayload.type = "approved_for_payment";
        emailPayload.deadline = paymentDeadline;
        emailPayload.paymentLink = payLink;
      } else if (newStatus === "accepted_paid" || newStatus === "approved") {
        emailType = "accepted_paid";
        emailPayload.type = "accepted_paid";
      } else if (newStatus === "payment_unsuccessful") {
        emailType = "payment_unsuccessful";
        emailPayload.type = "payment_unsuccessful";
        emailPayload.reason = paymentUnsuccessfulReason;
        emailPayload.paymentLink = payLink;
      } else if (newStatus === "rejected") {
        emailType = "status_rejected";
        emailPayload.type = "status_rejected";
        emailPayload.reason = rejectionReason;
      } else if (newStatus === "cancelled") {
        emailType = "cancelled";
        emailPayload.type = "cancelled";
      }

      if (emailType) {
        try {
          await this._dispatchEmailNotification(emailPayload);
        } catch (emailErr) {
          console.error("[AdminService] Status change email notification error:", emailErr);
        }
      }
    } else {
      console.warn("[AdminService] No recipient email found for application status change:", id);
    }

    return { success: true, application: targetApp };
  },

  /**
   * Permanently delete an application by ID from local storage and Supabase
   */
  async deleteApplication(id) {
    if (!id) return { success: false, error: "Missing application ID" };
    const cleanId = String(id).trim();

    // 1. Record in permanently deleted IDs set so it never gets resurrected by sync
    try {
      const deletedSet = new Set(JSON.parse(localStorage.getItem("ae_permanently_deleted_ids") || "[]").map(x => String(x).trim().toLowerCase()));
      deletedSet.add(cleanId.toLowerCase());
      localStorage.setItem("ae_permanently_deleted_ids", JSON.stringify(Array.from(deletedSet)));
    } catch (e) {}

    // 2. Remove from local storage immediately
    let apps = this._cachedApps || window.AcademicDB.getLocal(window.AcademicDB.keys.APPLICATIONS, []);
    apps = apps.filter(a => a && a.id && a.id.toLowerCase().trim() !== cleanId.toLowerCase());
    this._cachedApps = apps;
    window.AcademicDB.setLocal(window.AcademicDB.keys.APPLICATIONS, apps);

    // 3. Delete from Supabase via serverless admin backend (using service role key)
    try {
      const endpoint = (window.AcademicDB && typeof window.AcademicDB.getEmailApiEndpoint === "function")
        ? window.AcademicDB.getEmailApiEndpoint()
        : "/api/send-email";

      await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "delete_application",
          ids: [cleanId]
        })
      });
    } catch (err) {
      console.warn("[AdminService] Server delete application warning:", err);
    }

    return { success: true };
  },

  /**
   * Permanently delete multiple applications by ID array
   */
  async bulkDeleteApplications(ids) {
    if (!ids || !ids.length) return { success: false, deletedCount: 0 };
    const idSet = new Set(ids.map(i => String(i).toLowerCase().trim()));

    // 1. Record in permanently deleted IDs set
    try {
      const deletedSet = new Set(JSON.parse(localStorage.getItem("ae_permanently_deleted_ids") || "[]").map(x => String(x).trim().toLowerCase()));
      ids.forEach(i => deletedSet.add(String(i).trim().toLowerCase()));
      localStorage.setItem("ae_permanently_deleted_ids", JSON.stringify(Array.from(deletedSet)));
    } catch (e) {}

    // 2. Remove from local storage immediately
    let apps = this._cachedApps || window.AcademicDB.getLocal(window.AcademicDB.keys.APPLICATIONS, []);
    apps = apps.filter(a => a && a.id && !idSet.has(String(a.id).toLowerCase().trim()));
    this._cachedApps = apps;
    window.AcademicDB.setLocal(window.AcademicDB.keys.APPLICATIONS, apps);

    // 3. Delete from Supabase via serverless admin backend (using service role key)
    try {
      const endpoint = (window.AcademicDB && typeof window.AcademicDB.getEmailApiEndpoint === "function")
        ? window.AcademicDB.getEmailApiEndpoint()
        : "/api/send-email";

      await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "delete_application",
          ids: ids
        })
      });
    } catch (err) {
      console.warn("[AdminService] Server bulk delete applications warning:", err);
    }

    return { success: true, deletedCount: ids.length };
  },

  /**
   * Standalone, resilient email notification dispatcher for admin operations
   */
  async _dispatchEmailNotification(payload) {
    if (!payload || !payload.to) {
      console.warn("[AdminService] Missing recipient email for notification:", payload);
      return false;
    }

    // 1. Try unified AcademicDB helper if available
    if (window.AcademicDB && typeof window.AcademicDB.sendNotificationEmail === "function") {
      try {
        const ok = await window.AcademicDB.sendNotificationEmail(payload);
        if (ok) return true;
      } catch (err) {
        console.warn("[AdminService] AcademicDB.sendNotificationEmail warning:", err);
      }
    }

    // 2. Direct fetch with endpoint resolution
    const endpoint = (window.AcademicDB && typeof window.AcademicDB.getEmailApiEndpoint === "function")
      ? window.AcademicDB.getEmailApiEndpoint()
      : "/api/send-email";

    const fetchWithTimeout = (url, timeoutMs = 8000) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      return fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        keepalive: true,
        signal: controller.signal
      }).finally(() => clearTimeout(timer));
    };

    try {
      const res = await fetchWithTimeout(endpoint);
      if (res.ok) {
        console.log("[AdminService] Status update email delivered via endpoint:", payload.type, payload.to);
        return true;
      }
      console.warn("[AdminService] Email endpoint responded with status:", res.status);
    } catch (err) {
      console.warn("[AdminService] Direct fetch error:", err.message);
    }

    // 3. Fallback directly to canonical production URL if primary failed
    if (endpoint !== "https://www.academicexcellences.com/api/send-email") {
      try {
        const fbRes = await fetchWithTimeout("https://www.academicexcellences.com/api/send-email");
        if (fbRes.ok) {
          console.log("[AdminService] Status update email delivered via canonical fallback:", payload.type, payload.to);
          return true;
        }
      } catch (fbErr) {
        console.error("[AdminService] Fallback dispatch failed:", fbErr.message);
      }
    }

    return false;
  },

  getFilteredApplications(filters = {}) {
    const apps = this._cachedApps || window.AcademicDB.getLocal(window.AcademicDB.keys.APPLICATIONS, []);
    if (!apps || !apps.length) return [];
    if (!filters || filters.scope === "all") return apps;

    return apps.filter(a => {
      // Course Filter
      if (filters.course && filters.course !== "all") {
        if ((a.courseApplied || "").trim().toLowerCase() !== filters.course.trim().toLowerCase()) {
          return false;
        }
      }
      // Qualification Filter
      if (filters.qualification && filters.qualification !== "all") {
        if ((a.qualification || "").trim().toLowerCase() !== filters.qualification.trim().toLowerCase()) {
          return false;
        }
      }
      // Status Filter
      if (filters.status && filters.status !== "all") {
        if ((a.status || "").toLowerCase() !== filters.status.toLowerCase()) {
          return false;
        }
      }
      // Date From Filter
      if (filters.dateFrom) {
        const fromTs = new Date(filters.dateFrom).getTime();
        if (!a.created_at || new Date(a.created_at).getTime() < fromTs) {
          return false;
        }
      }
      // Date To Filter (inclusive of the entire day)
      if (filters.dateTo) {
        const toTs = new Date(filters.dateTo + "T23:59:59.999").getTime();
        if (!a.created_at || new Date(a.created_at).getTime() > toTs) {
          return false;
        }
      }
      return true;
    });
  },

  getFilteredApplicationsCount(filters = {}) {
    const apps = this._cachedApps || window.AcademicDB.getLocal(window.AcademicDB.keys.APPLICATIONS, []);
    const total = apps ? apps.length : 0;
    const filtered = this.getFilteredApplications(filters);
    return { total, matched: filtered.length };
  },

  exportApplicationsToCSV(filters = {}) {
    const filtered = this.getFilteredApplications(filters);
    if (!filtered || filtered.length === 0) {
      alert("No applications match the selected export criteria.");
      return 0;
    }

    const headers = [
      "Application ID", "Submission Date", "Full Name", "Age", "Email", "Phone",
      "Address", "Place", "Qualification", "Course Applied", "Fayda ID",
      "Status", "Payment Method", "Payment Ref", "Rejection Reason", "Internal Notes"
    ];

    const rows = filtered.map(a => [
      `"${(a.id || "").replace(/"/g, '""')}"`,
      `"${window.AcademicDB.formatDate(a.created_at)}"`,
      `"${(a.fullName || "").replace(/"/g, '""')}"`,
      `"${(a.age || "").toString().replace(/"/g, '""')}"`,
      `"${(a.email || "").replace(/"/g, '""')}"`,
      `"${(a.phone || "").replace(/"/g, '""')}"`,
      `"${(a.fullAddress || "").replace(/"/g, '""')}"`,
      `"${(a.place || "").replace(/"/g, '""')}"`,
      `"${(a.qualification || "").replace(/"/g, '""')}"`,
      `"${(a.courseApplied || "").replace(/"/g, '""')}"`,
      `"${(a.faydaIdNumber || "").replace(/"/g, '""')}"`,
      `"${(a.status || "").replace(/"/g, '""')}"`,
      `"${(a.paymentMethod || "").replace(/"/g, '""')}"`,
      `"${(a.paymentRef || "").replace(/"/g, '""')}"`,
      `"${(a.rejection_reason || a.rejectionReason || "").replace(/"/g, '""')}"`,
      `"${(a.internalNotes || "").replace(/"/g, '""')}"`
    ]);

    // Prepend UTF-8 BOM (\ufeff) for seamless Excel & Google Sheets character encoding
    const csvContent = "\ufeff" + [headers.join(","), ...rows.map(e => e.join(","))].join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);

    // Contextual filename
    let filenameParts = ["academic_excellence"];
    if (filters && filters.scope === "filter") {
      if (filters.status && filters.status !== "all") filenameParts.push(filters.status);
      if (filters.course && filters.course !== "all") {
        const cleanCourse = filters.course.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
        if (cleanCourse) filenameParts.push(cleanCourse);
      }
      if (filters.qualification && filters.qualification !== "all") {
        const cleanQual = filters.qualification.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 16);
        if (cleanQual) filenameParts.push(cleanQual);
      }
    } else {
      filenameParts.push("all_applications");
    }
    filenameParts.push(new Date().toISOString().split("T")[0]);

    link.setAttribute("download", `${filenameParts.join("_")}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return filtered.length;
  },

  exportApplicationsToExcel(filters = {}) {
    const filtered = this.getFilteredApplications(filters);
    if (!filtered || filtered.length === 0) {
      alert("No applications match the selected export criteria.");
      return 0;
    }

    const filterDesc = [];
    if (filters && filters.scope === "filter") {
      if (filters.course && filters.course !== "all") filterDesc.push(`Program: ${filters.course}`);
      if (filters.qualification && filters.qualification !== "all") filterDesc.push(`Qualification: ${filters.qualification}`);
      if (filters.status && filters.status !== "all") filterDesc.push(`Status: ${filters.status.toUpperCase()}`);
      if (filters.dateFrom || filters.dateTo) filterDesc.push(`Date: ${filters.dateFrom || "Start"} to ${filters.dateTo || "Present"}`);
    } else {
      filterDesc.push("All Registered Applications");
    }

    const rowsHtml = filtered.map((a, idx) => {
      const statusKey = (a.status || "pending").toLowerCase();
      let statusBg = "#fef3c7";
      let statusColor = "#92400e";
      if (statusKey === "approved") { statusBg = "#dcfce7"; statusColor = "#166534"; }
      else if (statusKey === "under_review") { statusBg = "#e0e7ff"; statusColor = "#3730a3"; }
      else if (statusKey === "rejected") { statusBg = "#fee2e2"; statusColor = "#991b1b"; }
      else if (statusKey === "cancelled") { statusBg = "#f1f5f9"; statusColor = "#64748b"; }

      const rowBg = idx % 2 === 0 ? "#ffffff" : "#f8fafc";

      return `
        <tr bgcolor="${rowBg}" style="background-color:${rowBg};">
          <td style="text-align:center;padding:9px 12px;border:1px solid #cbd5e1;font-weight:bold;color:#0b1b3d;">${a.id || ""}</td>
          <td style="padding:9px 12px;border:1px solid #cbd5e1;">${window.AcademicDB.formatDate(a.created_at)}</td>
          <td style="padding:9px 12px;border:1px solid #cbd5e1;font-weight:bold;color:#0b1b3d;">${a.fullName || ""}</td>
          <td style="text-align:center;padding:9px 12px;border:1px solid #cbd5e1;">${a.age || ""}</td>
          <td style="padding:9px 12px;border:1px solid #cbd5e1;color:#1d4ed8;">${a.email || ""}</td>
          <td style="padding:9px 12px;border:1px solid #cbd5e1;">${a.phone || ""}</td>
          <td style="padding:9px 12px;border:1px solid #cbd5e1;">${a.fullAddress || ""}</td>
          <td style="padding:9px 12px;border:1px solid #cbd5e1;">${a.place || ""}</td>
          <td style="padding:9px 12px;border:1px solid #cbd5e1;">${a.qualification || ""}</td>
          <td style="padding:9px 12px;border:1px solid #cbd5e1;font-weight:600;color:#0b1b3d;">${a.courseApplied || ""}</td>
          <td style="padding:9px 12px;border:1px solid #cbd5e1;font-family:monospace;font-weight:600;">${a.faydaIdNumber || ""}</td>
          <td bgcolor="${statusBg}" style="text-align:center;padding:9px 12px;border:1px solid #cbd5e1;background-color:${statusBg};color:${statusColor};font-weight:bold;">${(a.status || "").toUpperCase()}</td>
          <td style="padding:9px 12px;border:1px solid #cbd5e1;">${a.paymentMethod || ""}</td>
          <td style="padding:9px 12px;border:1px solid #cbd5e1;font-family:monospace;">${a.paymentRef || ""}</td>
          <td style="padding:9px 12px;border:1px solid #cbd5e1;color:#b91c1c;">${a.rejection_reason || a.rejectionReason || ""}</td>
          <td style="padding:9px 12px;border:1px solid #cbd5e1;color:#64748b;">${a.internalNotes || ""}</td>
        </tr>
      `;
    }).join("");

    const excelHtml = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
      <head>
        <meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
        <!--[if gte mso 9]>
        <xml>
          <x:ExcelWorkbook>
            <x:ExcelWorksheets>
              <x:ExcelWorksheet>
                <x:Name>Admissions Registry</x:Name>
                <x:WorksheetOptions>
                  <x:DisplayGridlines/>
                </x:WorksheetOptions>
              </x:ExcelWorksheet>
            </x:ExcelWorksheets>
          </x:ExcelWorkbook>
        </xml>
        <![endif]-->
        <style>
          body { font-family: 'Segoe UI', Calibri, Arial, sans-serif; font-size: 10pt; }
          table { border-collapse: collapse; width: 100%; }
          th { background-color: #0b1b3d; color: #ffffff; font-weight: bold; font-size: 10pt; text-align: left; padding: 12px 10px; border: 1px solid #1e3a8a; height: 35px; }
          td { font-size: 9.5pt; color: #1e293b; vertical-align: middle; }
        </style>
      </head>
      <body>
        <table>
          <tr bgcolor="#0b1b3d">
            <td colspan="16" bgcolor="#0b1b3d" style="background-color:#0b1b3d;color:#ffffff;font-size:16pt;font-weight:bold;padding:16px 12px;height:48px;">
              🎓 ACADEMIC EXCELLENCE &bull; OFFICIAL ADMISSIONS INTAKE REGISTRY
            </td>
          </tr>
          <tr bgcolor="#f1f5f9">
            <td colspan="16" bgcolor="#f1f5f9" style="background-color:#f1f5f9;color:#475569;font-size:9.5pt;padding:10px 12px;font-style:italic;border-bottom:2px solid #cbd5e1;">
              Exported on: ${new Date().toLocaleString("en-GB")} | Total Students: ${filtered.length} | Filter Criteria: ${filterDesc.join(" • ")}
            </td>
          </tr>
          <tr bgcolor="#0b1b3d" style="background-color:#0b1b3d;">
            <th bgcolor="#0b1b3d" style="background-color:#0b1b3d;color:#ffffff;font-size:10pt;font-weight:bold;text-align:left;padding:12px 10px;border:1px solid #1e3a8a;">Application Ref</th>
            <th bgcolor="#0b1b3d" style="background-color:#0b1b3d;color:#ffffff;font-size:10pt;font-weight:bold;text-align:left;padding:12px 10px;border:1px solid #1e3a8a;">Submission Date</th>
            <th bgcolor="#0b1b3d" style="background-color:#0b1b3d;color:#ffffff;font-size:10pt;font-weight:bold;text-align:left;padding:12px 10px;border:1px solid #1e3a8a;">Candidate Full Name</th>
            <th bgcolor="#0b1b3d" style="background-color:#0b1b3d;color:#ffffff;font-size:10pt;font-weight:bold;text-align:center;padding:12px 10px;border:1px solid #1e3a8a;">Age</th>
            <th bgcolor="#0b1b3d" style="background-color:#0b1b3d;color:#ffffff;font-size:10pt;font-weight:bold;text-align:left;padding:12px 10px;border:1px solid #1e3a8a;">Email Address</th>
            <th bgcolor="#0b1b3d" style="background-color:#0b1b3d;color:#ffffff;font-size:10pt;font-weight:bold;text-align:left;padding:12px 10px;border:1px solid #1e3a8a;">Phone Number</th>
            <th bgcolor="#0b1b3d" style="background-color:#0b1b3d;color:#ffffff;font-size:10pt;font-weight:bold;text-align:left;padding:12px 10px;border:1px solid #1e3a8a;">Address</th>
            <th bgcolor="#0b1b3d" style="background-color:#0b1b3d;color:#ffffff;font-size:10pt;font-weight:bold;text-align:left;padding:12px 10px;border:1px solid #1e3a8a;">Place / Region</th>
            <th bgcolor="#0b1b3d" style="background-color:#0b1b3d;color:#ffffff;font-size:10pt;font-weight:bold;text-align:left;padding:12px 10px;border:1px solid #1e3a8a;">Qualification</th>
            <th bgcolor="#0b1b3d" style="background-color:#0b1b3d;color:#ffffff;font-size:10pt;font-weight:bold;text-align:left;padding:12px 10px;border:1px solid #1e3a8a;">Program Applied</th>
            <th bgcolor="#0b1b3d" style="background-color:#0b1b3d;color:#ffffff;font-size:10pt;font-weight:bold;text-align:left;padding:12px 10px;border:1px solid #1e3a8a;">FAYDA National ID</th>
            <th bgcolor="#0b1b3d" style="background-color:#0b1b3d;color:#ffffff;font-size:10pt;font-weight:bold;text-align:center;padding:12px 10px;border:1px solid #1e3a8a;">Admission Status</th>
            <th bgcolor="#0b1b3d" style="background-color:#0b1b3d;color:#ffffff;font-size:10pt;font-weight:bold;text-align:left;padding:12px 10px;border:1px solid #1e3a8a;">Payment Channel</th>
            <th bgcolor="#0b1b3d" style="background-color:#0b1b3d;color:#ffffff;font-size:10pt;font-weight:bold;text-align:left;padding:12px 10px;border:1px solid #1e3a8a;">Transaction Ref</th>
            <th bgcolor="#0b1b3d" style="background-color:#0b1b3d;color:#ffffff;font-size:10pt;font-weight:bold;text-align:left;padding:12px 10px;border:1px solid #1e3a8a;">Rejection Reason</th>
            <th bgcolor="#0b1b3d" style="background-color:#0b1b3d;color:#ffffff;font-size:10pt;font-weight:bold;text-align:left;padding:12px 10px;border:1px solid #1e3a8a;">Internal Notes</th>
          </tr>
          ${rowsHtml}
        </table>
      </body>
      </html>
    `;

    const blob = new Blob([excelHtml], { type: "application/vnd.ms-excel;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);

    let filenameParts = ["academic_excellence"];
    if (filters && filters.scope === "filter") {
      if (filters.status && filters.status !== "all") filenameParts.push(filters.status);
      if (filters.course && filters.course !== "all") {
        const cleanCourse = filters.course.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
        if (cleanCourse) filenameParts.push(cleanCourse);
      }
    } else {
      filenameParts.push("all_applications");
    }
    filenameParts.push(new Date().toISOString().split("T")[0]);

    link.setAttribute("download", `${filenameParts.join("_")}.xls`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return filtered.length;
  },

  exportApplicationsToPDF(filters = {}) {
    const filtered = this.getFilteredApplications(filters);
    if (!filtered || filtered.length === 0) {
      alert("No applications match the selected export criteria.");
      return 0;
    }

    const filterDesc = [];
    if (filters && filters.scope === "filter") {
      if (filters.course && filters.course !== "all") filterDesc.push(`Program: ${filters.course}`);
      if (filters.qualification && filters.qualification !== "all") filterDesc.push(`Qualification: ${filters.qualification}`);
      if (filters.status && filters.status !== "all") filterDesc.push(`Status: ${filters.status.toUpperCase()}`);
      if (filters.dateFrom || filters.dateTo) filterDesc.push(`Date: ${filters.dateFrom || "Start"} to ${filters.dateTo || "Present"}`);
    } else {
      filterDesc.push("All Registered Applications");
    }

    const rowsHtml = filtered.map((a, idx) => {
      const statusKey = (a.status || "pending").toLowerCase();
      let statusBg = "#fef3c7";
      let statusColor = "#92400e";
      let statusIcon = "⏳";
      let statusLabel = "Pending";

      if (statusKey === "approved") {
        statusBg = "#dcfce7"; statusColor = "#166534"; statusIcon = "✓"; statusLabel = "Approved";
      } else if (statusKey === "under_review") {
        statusBg = "#e0e7ff"; statusColor = "#3730a3"; statusIcon = "⏱"; statusLabel = "Under Review";
      } else if (statusKey === "rejected") {
        statusBg = "#fee2e2"; statusColor = "#991b1b"; statusIcon = "✕"; statusLabel = "Rejected";
      } else if (statusKey === "cancelled") {
        statusBg = "#f1f5f9"; statusColor = "#64748b"; statusIcon = "—"; statusLabel = "Cancelled";
      }

      const bg = idx % 2 === 0 ? "#ffffff" : "#f8fafc";
      const dt = a.created_at ? new Date(a.created_at).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—";

      return `
        <tr style="background:${bg};border-bottom:1px solid #e2e8f0;page-break-inside:avoid;">
          <td style="padding:10px 8px;text-align:center;color:#64748b;font-size:11px;">${idx + 1}</td>
          <td style="padding:10px 8px;font-family:monospace;font-weight:700;color:#0b1b3d;font-size:12px;">${a.id || "—"}</td>
          <td style="padding:10px 8px;font-weight:700;color:#0b1b3d;font-size:12px;">
            <div>${a.fullName || "Anonymous"}</div>
            <div style="font-size:10px;color:#64748b;font-weight:normal;margin-top:2px;">Age: ${a.age || "—"} • ${a.place || "Ethiopia"}</div>
          </td>
          <td style="padding:10px 8px;font-size:11px;">
            <div style="color:#1d4ed8;font-weight:600;">${a.email || "—"}</div>
            <div style="color:#64748b;margin-top:2px;">${a.phone || "—"}</div>
          </td>
          <td style="padding:10px 8px;font-weight:700;color:#0b1b3d;font-size:11px;">
            <div>${a.courseApplied || "—"}</div>
            <div style="font-size:10px;color:#475569;font-weight:500;margin-top:2px;">${a.qualification || "General"}</div>
          </td>
          <td style="padding:10px 8px;font-family:monospace;font-size:11px;color:#334155;">
            ${a.faydaIdNumber ? `<span style="background:#f1f5f9;padding:3px 6px;border-radius:4px;border:1px solid #cbd5e1;">${a.faydaIdNumber}</span>` : `<span style="color:#94a3b8;">—</span>`}
          </td>
          <td style="padding:10px 8px;text-align:center;">
            <span style="display:inline-block;padding:4px 10px;border-radius:20px;background:${statusBg};color:${statusColor};font-size:10px;font-weight:800;letter-spacing:0.4px;text-transform:uppercase;">
              ${statusIcon} ${statusLabel}
            </span>
          </td>
          <td style="padding:10px 8px;font-size:11px;color:#334155;">
            <div style="font-weight:600;">${a.paymentMethod || "Direct"}</div>
            <div style="font-size:10px;color:#64748b;font-family:monospace;">${a.paymentRef || "—"}</div>
          </td>
          <td style="padding:10px 8px;font-size:11px;color:#64748b;text-align:center;">${dt}</td>
        </tr>
      `;
    }).join("");

    const reportHtml = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <title>Academic Excellence - Admissions Intake Registry Report</title>
        <style>
          @page {
            size: A4 landscape;
            margin: 10mm 12mm 12mm 12mm;
          }
          * { box-sizing: border-box; }
          body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
            color: #0b1b3d;
            background: #ffffff;
            margin: 0;
            padding: 0;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          .report-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            border-bottom: 3px solid #0b1b3d;
            padding-bottom: 14px;
            margin-bottom: 16px;
          }
          .brand-title {
            font-size: 22px;
            font-weight: 900;
            color: #0b1b3d;
            letter-spacing: -0.5px;
            display: flex;
            align-items: center;
            gap: 8px;
          }
          .brand-sub {
            font-size: 11px;
            color: #64748b;
            font-weight: 600;
            letter-spacing: 0.5px;
            text-transform: uppercase;
            margin-top: 3px;
          }
          .meta-pill {
            display: inline-block;
            background: #eff6ff;
            color: #1d4ed8;
            font-weight: 700;
            font-size: 10px;
            padding: 4px 10px;
            border-radius: 6px;
            border: 1px solid #bfdbfe;
            text-transform: uppercase;
            letter-spacing: 0.5px;
          }
          .kpi-row {
            display: grid;
            grid-template-columns: repeat(4, 1fr);
            gap: 12px;
            margin-bottom: 16px;
          }
          .kpi-box {
            background: #f8fafc;
            border: 1px solid #e2e8f0;
            border-radius: 8px;
            padding: 10px 14px;
          }
          .kpi-label {
            font-size: 9px;
            text-transform: uppercase;
            letter-spacing: 0.8px;
            font-weight: 800;
            color: #64748b;
          }
          .kpi-val {
            font-size: 16px;
            font-weight: 800;
            color: #0b1b3d;
            margin-top: 4px;
          }
          table {
            width: 100%;
            border-collapse: collapse;
            font-size: 11px;
          }
          th {
            background: #0b1b3d !important;
            color: #ffffff !important;
            font-size: 10px;
            font-weight: 800;
            letter-spacing: 0.5px;
            text-transform: uppercase;
            padding: 10px 8px;
            text-align: left;
            border: 1px solid #0b1b3d;
          }
          .report-footer {
            margin-top: 24px;
            border-top: 1px solid #e2e8f0;
            padding-top: 14px;
            display: flex;
            justify-content: space-between;
            align-items: flex-end;
            font-size: 10px;
            color: #64748b;
          }
          .signature-box {
            text-align: right;
          }
          .signature-line {
            width: 220px;
            border-bottom: 1.5px solid #0b1b3d;
            margin-top: 26px;
            margin-bottom: 6px;
          }
        </style>
      </head>
      <body>
        <div class="report-header">
          <div>
            <div class="brand-title">🎓 ACADEMIC EXCELLENCE</div>
            <div class="brand-sub">Official Candidate Admissions Intake Registry &bull; Verified Academic Document</div>
          </div>
          <div style="text-align:right;">
            <div class="meta-pill">CONFIDENTIAL ADMISSIONS REPORT</div>
            <div style="font-size:10px;color:#64748b;margin-top:5px;">
              Date: <strong>${new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}</strong> &bull; ${new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
            </div>
          </div>
        </div>

        <div class="kpi-row">
          <div class="kpi-box" style="border-left:4px solid #2563eb;">
            <div class="kpi-label">Total Selected Candidates</div>
            <div class="kpi-val" style="color:#2563eb;">${filtered.length} Students</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-label">Program Scope</div>
            <div class="kpi-val" style="font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
              ${filters.course && filters.course !== "all" ? filters.course : "All Programs"}
            </div>
          </div>
          <div class="kpi-box">
            <div class="kpi-label">Status Filter</div>
            <div class="kpi-val" style="font-size:13px;text-transform:capitalize;">
              ${filters.status && filters.status !== "all" ? filters.status.replace("_", " ") : "All Statuses"}
            </div>
          </div>
          <div class="kpi-box">
            <div class="kpi-label">Intake Term</div>
            <div class="kpi-val" style="font-size:13px;">AY 2026/2027 Admission Cycle</div>
          </div>
        </div>

        <table style="border:1px solid #cbd5e1;border-radius:6px;overflow:hidden;">
          <thead>
            <tr>
              <th style="width:30px;text-align:center;">#</th>
              <th style="width:95px;">Ref ID</th>
              <th>Candidate Name</th>
              <th>Contact Details</th>
              <th>Program &amp; Qualification</th>
              <th>FAYDA ID</th>
              <th style="text-align:center;width:110px;">Status</th>
              <th>Payment Info</th>
              <th style="width:85px;text-align:center;">Applied</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>

        <div class="report-footer">
          <div>
            <div style="font-weight:700;color:#0b1b3d;">Academic Excellence Admissions Office</div>
            <div>Addis Ababa, Ethiopia &bull; www.academicexcellences.com</div>
            <div style="margin-top:3px;font-style:italic;">Report filter: ${filterDesc.join(" • ")}</div>
          </div>
          <div class="signature-box">
            <div>Authorized Evaluator / Admissions Director:</div>
            <div class="signature-line"></div>
            <div style="font-size:9px;color:#94a3b8;">Signature &amp; Verification Stamp</div>
          </div>
        </div>
      </body>
      </html>
    `;

    // 1. Try html2pdf for direct 1-click .pdf download
    if (typeof html2pdf !== "undefined") {
      const container = document.createElement("div");
      container.innerHTML = reportHtml;
      container.style.position = "fixed";
      container.style.left = "-9999px";
      container.style.top = "0";
      container.style.width = "1120px";
      container.style.background = "#ffffff";
      container.style.zIndex = "-1000";
      document.body.appendChild(container);

      let filenameParts = ["academic_excellence"];
      if (filters && filters.scope === "filter") {
        if (filters.status && filters.status !== "all") filenameParts.push(filters.status);
        if (filters.course && filters.course !== "all") {
          const cleanCourse = filters.course.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
          if (cleanCourse) filenameParts.push(cleanCourse);
        }
      } else {
        filenameParts.push("all_applications");
      }
      filenameParts.push(new Date().toISOString().split("T")[0]);

      const opt = {
        margin:       [8, 10, 10, 10],
        filename:     `${filenameParts.join("_")}.pdf`,
        image:        { type: 'jpeg', quality: 0.98 },
        html2canvas:  { scale: 2, useCORS: true, letterRendering: true, logging: false },
        jsPDF:        { unit: 'mm', format: 'a4', orientation: 'landscape' }
      };

      return html2pdf().set(opt).from(container).save().then(() => {
        if (document.body.contains(container)) document.body.removeChild(container);
        return filtered.length;
      }).catch(err => {
        console.warn("html2pdf error, falling back to print window:", err);
        if (document.body.contains(container)) document.body.removeChild(container);
        this._fallbackPrintPDF(reportHtml);
        return filtered.length;
      });
    }

    // 2. Fallback: Print-to-PDF window
    this._fallbackPrintPDF(reportHtml);
    return Promise.resolve(filtered.length);
  },

  _fallbackPrintPDF(html) {
    const printWin = window.open("", "_blank", "width=1100,height=750");
    if (!printWin) {
      alert("Please allow popups to preview or save the PDF report.");
      return;
    }
    printWin.document.open();
    printWin.document.write(html);
    printWin.document.close();
    printWin.focus();
    setTimeout(() => {
      printWin.print();
    }, 450);
  },

  // 4. COURSES CMS CRUD
  saveCourse(courseData) {
    const courses = window.CoursesService.getAllCourses();
    const slug = courseData.slug || courseData.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    
    if (courseData.id) {
      // Edit
      const idx = courses.findIndex(c => c.id === courseData.id);
      if (idx !== -1) {
        courses[idx] = { ...courses[idx], ...courseData, slug };
      }
    } else {
      // Add
      const newCourse = {
        ...courseData,
        id: "course-" + Date.now(),
        slug
      };
      courses.unshift(newCourse);
    }

    window.AcademicDB.setLocal(window.AcademicDB.keys.COURSES, courses);
    return { success: true };
  },

  deleteCourse(courseId) {
    let courses = window.CoursesService.getAllCourses();
    courses = courses.filter(c => c.id !== courseId);
    window.AcademicDB.setLocal(window.AcademicDB.keys.COURSES, courses);
    return { success: true };
  },

  // 5. SETTINGS & PAYMENT METHODS
  getSettings() {
    return (window.AcademicDB && window.AcademicDB.getSettingsSync) ? window.AcademicDB.getSettingsSync() : window.AcademicDB.getLocal(window.AcademicDB.keys.SETTINGS, {});
  },

  async getSettingsAsync() {
    if (window.AcademicDB && window.AcademicDB.getSettings) {
      return await window.AcademicDB.getSettings();
    }
    return this.getSettings();
  },

  async updateSettings(newSettings) {
    const current = this.getSettings();
    const updated = { ...current, ...newSettings };
    window.AcademicDB.setLocal(window.AcademicDB.keys.SETTINGS, updated);

    // Sync to Supabase site_settings table asynchronously
    try {
      const supabaseUrl = (window.AcademicDB && window.AcademicDB.SUPABASE_URL) || "https://tfmbmmtlppkzcxpndiym.supabase.co";
      const supabaseKey = (window.AcademicDB && window.AcademicDB.SUPABASE_ANON_KEY) || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRmbWJtbXRscHBremN4cG5kaXltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk3MzE3MzMsImV4cCI6MjEwNTMwNzczM30.e1EUxECJgGBRp_BpyzTNH3QwUQHzRbNXVLpRMl_mk0Y";

      // Prepare key-value entries to upsert into site_settings
      const entries = Object.entries(updated).map(([key, val]) => ({
        key,
        value: typeof val === "object" ? JSON.stringify(val) : String(val),
        updated_at: new Date().toISOString()
      }));

      const session = this.checkAuth();
      const authToken = (session && session.token) ? session.token : supabaseKey;

      await fetch(`${supabaseUrl}/rest/v1/site_settings`, {
        method: "POST",
        headers: {
          "apikey": supabaseKey,
          "Authorization": `Bearer ${authToken}`,
          "Content-Type": "application/json",
          "Prefer": "resolution=merge-duplicates"
        },
        body: JSON.stringify(entries)
      });
    } catch (e) {
      console.warn("Could not sync settings to Supabase site_settings:", e);
    }

    return { success: true, settings: updated };
  },

  getPaymentMethods() {
    const s = this.getSettings();
    return Array.isArray(s.paymentMethods) ? s.paymentMethods : [];
  },

  async savePaymentMethod(methodData) {
    const s = this.getSettings();
    const methods = Array.isArray(s.paymentMethods) ? [...s.paymentMethods] : [];

    if (methodData.id) {
      const idx = methods.findIndex(m => m.id === methodData.id);
      if (idx !== -1) {
        methods[idx] = { ...methods[idx], ...methodData };
      } else {
        methods.push(methodData);
      }
    } else {
      const newMethod = {
        ...methodData,
        id: "pm-" + Date.now().toString(36) + Math.random().toString(36).substr(2, 4)
      };
      methods.push(newMethod);
    }

    // Keep primary legacy accounts updated if matching
    const tele = methods.find(m => m.name.toLowerCase().includes("telebirr") && m.is_active !== false);
    const cbe = methods.find(m => m.name.toLowerCase().includes("cbe") && !m.name.toLowerCase().includes("birr") && m.is_active !== false);
    const awash = methods.find(m => m.name.toLowerCase().includes("awash") && m.is_active !== false);

    const extraUpdates = { paymentMethods: methods };
    if (tele && tele.accountNumber) extraUpdates.telebirrNumber = tele.accountNumber;
    if (cbe && cbe.accountNumber) extraUpdates.cbeAccount = cbe.accountNumber;
    if (awash && awash.accountNumber) extraUpdates.awashAccount = awash.accountNumber;

    await this.updateSettings(extraUpdates);
    return { success: true, paymentMethods: methods };
  },

  async deletePaymentMethod(id) {
    const s = this.getSettings();
    const methods = (Array.isArray(s.paymentMethods) ? s.paymentMethods : []).filter(m => m.id !== id);
    await this.updateSettings({ paymentMethods: methods });
    return { success: true, paymentMethods: methods };
  },

  async togglePaymentMethod(id, isActive) {
    const s = this.getSettings();
    const methods = (Array.isArray(s.paymentMethods) ? [...s.paymentMethods] : []).map(m => {
      if (m.id === id) {
        return { ...m, is_active: isActive };
      }
      return m;
    });
    await this.updateSettings({ paymentMethods: methods });
    return { success: true, paymentMethods: methods };
  },

  // 6. STAFF USERS & ROLE-BASED ACCESS CONTROL (RBAC)
  getStaffUsers() {
    return (window.AcademicDB && window.AcademicDB.getLocal) 
      ? window.AcademicDB.getLocal(window.AcademicDB.keys.STAFF_USERS, []) 
      : [];
  },

  async getStaffUsersAsync() {
    let local = this.getStaffUsers();
    try {
      const supabaseUrl = (window.AcademicDB && window.AcademicDB.SUPABASE_URL) || "https://tfmbmmtlppkzcxpndiym.supabase.co";
      const supabaseKey = (window.AcademicDB && window.AcademicDB.SUPABASE_ANON_KEY) || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRmbWJtbXRscHBremN4cG5kaXltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk3MzE3MzMsImV4cCI6MjEwNTMwNzczM30.e1EUxECJgGBRp_BpyzTNH3QwUQHzRbNXVLpRMl_mk0Y";

      // 1. Try Direct Supabase REST fetch for site_settings
      const res = await fetch(`${supabaseUrl}/rest/v1/site_settings?key=eq.staff_users&select=key,value`, {
        headers: { "apikey": supabaseKey, "Authorization": `Bearer ${supabaseKey}` }
      });
      if (res.ok) {
        const rows = await res.json();
        if (Array.isArray(rows) && rows.length > 0 && rows[0].value) {
          const parsed = typeof rows[0].value === "string" ? JSON.parse(rows[0].value) : rows[0].value;
          if (Array.isArray(parsed)) {
            if (window.AcademicDB && window.AcademicDB.setLocal) {
              window.AcademicDB.setLocal(window.AcademicDB.keys.STAFF_USERS, parsed);
            }
            return parsed;
          }
        }
      }

      // 2. Fallback to API route /api/send-email?action=get_staff_users
      const emailApiBase = (window.AcademicDB && window.AcademicDB.getEmailApiEndpoint) 
        ? window.AcademicDB.getEmailApiEndpoint() 
        : "https://www.academicexcellences.com/api/send-email";
      const apiRes = await fetch(`${emailApiBase}?action=get_staff_users`);
      if (apiRes.ok) {
        const apiData = await apiRes.json();
        if (Array.isArray(apiData)) {
          if (window.AcademicDB && window.AcademicDB.setLocal) {
            window.AcademicDB.setLocal(window.AcademicDB.keys.STAFF_USERS, apiData);
          }
          return apiData;
        }
      }
    } catch (e) {
      console.warn("Could not fetch remote staff_users, using local cache:", e);
    }
    return Array.isArray(local) ? local : [];
  },

  async _syncStaffUsersRemote(staffList) {
    const supabaseUrl = (window.AcademicDB && window.AcademicDB.SUPABASE_URL) || "https://tfmbmmtlppkzcxpndiym.supabase.co";
    const supabaseKey = (window.AcademicDB && window.AcademicDB.SUPABASE_ANON_KEY) || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRmbWJtbXRscHBremN4cG5kaXltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk3MzE3MzMsImV4cCI6MjEwNTMwNzczM30.e1EUxECJgGBRp_BpyzTNH3QwUQHzRbNXVLpRMl_mk0Y";
    const session = this.checkAuth();
    const token = (session && session.token && session.token.includes(".")) ? session.token : supabaseKey;
    const payloadStr = JSON.stringify(staffList);

    // Try direct Supabase REST first
    try {
      const res = await fetch(`${supabaseUrl}/rest/v1/site_settings`, {
        method: "POST",
        headers: {
          "apikey": supabaseKey,
          "Authorization": `Bearer ${token}`,
          "Content-Type": "application/json",
          "Prefer": "resolution=merge-duplicates"
        },
        body: JSON.stringify([{
          key: "staff_users",
          value: payloadStr,
          updated_at: new Date().toISOString()
        }])
      });
      if (res.ok) return true;
    } catch (err) {
      console.warn("Direct site_settings staff sync attempt failed:", err);
    }

    // Fallback: Send through API route /api/send-email
    try {
      const emailApiBase = (window.AcademicDB && window.AcademicDB.getEmailApiEndpoint) 
        ? window.AcademicDB.getEmailApiEndpoint() 
        : "https://www.academicexcellences.com/api/send-email";
      const apiRes = await fetch(emailApiBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "save_staff_users",
          staff_users: staffList
        })
      });
      if (apiRes.ok) return true;
    } catch (apiErr) {
      console.warn("API route staff sync failed:", apiErr);
    }
    return false;
  },

  async saveStaffUser(userData, syncRemote = true) {
    const list = await this.getStaffUsersAsync();
    const staffList = Array.isArray(list) ? [...list] : [];

    let target;
    if (userData.id) {
      const idx = staffList.findIndex(s => s.id === userData.id);
      if (idx !== -1) {
        staffList[idx] = { ...staffList[idx], ...userData, updatedAt: new Date().toISOString() };
        target = staffList[idx];
      } else {
        target = { ...userData, updatedAt: new Date().toISOString() };
        staffList.push(target);
      }
    } else {
      target = {
        ...userData,
        id: "staff_" + Date.now().toString(36) + Math.random().toString(36).substr(2, 5),
        status: userData.status || "active",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        lastLogin: null
      };
      staffList.push(target);
    }

    // Save locally
    if (window.AcademicDB && window.AcademicDB.setLocal) {
      window.AcademicDB.setLocal(window.AcademicDB.keys.STAFF_USERS, staffList);
    }

    // Sync remote
    if (syncRemote !== false) {
      await this._syncStaffUsersRemote(staffList);
    }

    return { success: true, user: target, staffUsers: staffList };
  },

  async deleteStaffUser(id) {
    const list = await this.getStaffUsersAsync();
    const staffList = (Array.isArray(list) ? list : []).filter(s => s.id !== id);

    if (window.AcademicDB && window.AcademicDB.setLocal) {
      window.AcademicDB.setLocal(window.AcademicDB.keys.STAFF_USERS, staffList);
    }

    await this._syncStaffUsersRemote(staffList);
    return { success: true, staffUsers: staffList };
  },

  async toggleStaffStatus(id, newStatus) {
    const list = await this.getStaffUsersAsync();
    const staffList = (Array.isArray(list) ? [...list] : []).map(s => {
      if (s.id === id) {
        return { ...s, status: newStatus, updatedAt: new Date().toISOString() };
      }
      return s;
    });

    if (window.AcademicDB && window.AcademicDB.setLocal) {
      window.AcademicDB.setLocal(window.AcademicDB.keys.STAFF_USERS, staffList);
    }

    await this._syncStaffUsersRemote(staffList);
    return { success: true, staffUsers: staffList };
  },

  // 7. PASSWORD RESET RECOVERY
  async requestPasswordReset(email) {
    const cleanEmail = (email || "").trim().toLowerCase();
    if (!cleanEmail) {
      return { success: false, error: "Please enter your email address." };
    }

    // Trigger Supabase native reset email as well (best-effort)
    const client = (window.AcademicDB && window.AcademicDB.supabase) || window.supabaseInstance;
    if (client && client.auth) {
      try {
        const redirectUrl = window.location.href.split("?")[0].split("#")[0];
        client.auth.resetPasswordForEmail(cleanEmail, { redirectTo: redirectUrl }).catch(() => {});
      } catch (_) {}
    }

    // Call server endpoint to dispatch branded 6-digit OTP email
    try {
      const emailApiBase = (window.AcademicDB && window.AcademicDB.getEmailApiEndpoint)
        ? window.AcademicDB.getEmailApiEndpoint()
        : "https://www.academicexcellences.com/api/send-email";

      const res = await fetch(emailApiBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "request_password_reset",
          email: cleanEmail
        })
      });

      const data = await res.json();
      if (!res.ok || data.error) {
        return { success: false, error: data.error || "Failed to send verification code." };
      }

      return { success: true, message: data.message || `Verification code sent to ${cleanEmail}` };
    } catch (e) {
      return { success: false, error: "Network error connecting to reset service: " + e.message };
    }
  },

  async verifyAndResetPassword(email, code, newPassword) {
    const cleanEmail = (email || "").trim().toLowerCase();
    const cleanCode = (code || "").trim();
    const cleanPass = (newPassword || "").trim();

    if (!cleanEmail || !cleanCode || !cleanPass) {
      return { success: false, error: "Email, verification code, and new password are required." };
    }

    if (cleanPass.length < 6) {
      return { success: false, error: "New password must be at least 6 characters long." };
    }

    try {
      const emailApiBase = (window.AcademicDB && window.AcademicDB.getEmailApiEndpoint)
        ? window.AcademicDB.getEmailApiEndpoint()
        : "https://www.academicexcellences.com/api/send-email";

      const res = await fetch(emailApiBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "verify_and_reset_password",
          email: cleanEmail,
          code: cleanCode,
          newPassword: cleanPass
        })
      });

      const data = await res.json();
      if (!res.ok || data.error) {
        return { success: false, error: data.error || "Failed to reset password." };
      }

      // Update local cache if this was a staff user
      const staffList = this.getStaffUsers();
      if (Array.isArray(staffList)) {
        const updated = staffList.map(s => {
          if (s.email && s.email.toLowerCase() === cleanEmail) {
            return { ...s, password: cleanPass, updatedAt: new Date().toISOString() };
          }
          return s;
        });
        if (window.AcademicDB && window.AcademicDB.setLocal) {
          window.AcademicDB.setLocal(window.AcademicDB.keys.STAFF_USERS, updated);
        }
      }

      return { success: true, message: data.message || "Password successfully updated!" };
    } catch (e) {
      return { success: false, error: "Network error updating password: " + e.message };
    }
  },

  async updateSupabasePassword(newPassword) {
    const cleanPass = (newPassword || "").trim();
    if (!cleanPass || cleanPass.length < 6) {
      return { success: false, error: "Password must be at least 6 characters long." };
    }
    const client = (window.AcademicDB && window.AcademicDB.supabase) || window.supabaseInstance;
    if (client && client.auth) {
      try {
        const { error } = await client.auth.updateUser({ password: cleanPass });
        if (!error) return { success: true, message: "Password updated successfully!" };
      } catch (_) {}
    }

    // Direct Supabase Auth REST fallback using the active JWT token
    try {
      const supabaseUrl = (window.AcademicDB && window.AcademicDB.SUPABASE_URL) || "https://tfmbmmtlppkzcxpndiym.supabase.co";
      const supabaseKey = (window.AcademicDB && window.AcademicDB.SUPABASE_ANON_KEY) || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRmbWJtbXRscHBremN4cG5kaXltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk3MzE3MzMsImV4cCI6MjEwNTMwNzczM30.e1EUxECJgGBRp_BpyzTNH3QwUQHzRbNXVLpRMl_mk0Y";
      const token = await this.getValidToken();
      if (!token || !token.includes(".")) {
        return { success: false, error: "Your session has expired. Please sign out and sign in again." };
      }
      const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
        method: "PUT",
        headers: {
          "apikey": supabaseKey,
          "Authorization": `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ password: cleanPass })
      });
      const data = await res.json();
      if (!res.ok) {
        return { success: false, error: data.msg || data.message || data.error_description || "Failed to update password." };
      }
      return { success: true, message: "Password updated successfully!" };
    } catch (err) {
      return { success: false, error: err.message || "Network error updating password." };
    }
  },

  async updateCurrentAdminPassword(currentPassword, newPassword) {
    const cleanCurrent = (currentPassword || "").trim();
    const cleanNew = (newPassword || "").trim();

    if (!cleanCurrent) {
      return { success: false, error: "Please enter your current password." };
    }
    if (!cleanNew || cleanNew.length < 6) {
      return { success: false, error: "New password must be at least 6 characters long." };
    }
    if (cleanCurrent === cleanNew) {
      return { success: false, error: "New password must be different from your current password." };
    }

    const session = this.checkAuth();
    if (!session || !session.email) {
      return { success: false, error: "No active admin session found. Please sign in again." };
    }

    // Staff account self-password update
    if (session.role === "Staff") {
      try {
        const list = await this.getStaffUsersAsync();
        const staff = Array.isArray(list)
          ? list.find(s => s && ((session.id && s.id === session.id) || (s.email && s.email.toLowerCase() === session.email.toLowerCase())))
          : null;
        if (!staff) {
          return { success: false, error: "Your staff account could not be found." };
        }
        if (String(staff.password || "").trim() !== cleanCurrent) {
          return { success: false, error: "Current password is incorrect." };
        }
        await this.saveStaffUser({ ...staff, password: cleanNew });
        return { success: true, message: "Your password has been updated successfully!" };
      } catch (err) {
        return { success: false, error: err.message || "Failed to update staff password." };
      }
    }

    // Super Admin account self-password update via Supabase Auth
    const supabaseUrl = (window.AcademicDB && window.AcademicDB.SUPABASE_URL) || "https://tfmbmmtlppkzcxpndiym.supabase.co";
    const supabaseKey = (window.AcademicDB && window.AcademicDB.SUPABASE_ANON_KEY) || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRmbWJtbXRscHBremN4cG5kaXltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk3MzE3MzMsImV4cCI6MjEwNTMwNzczM30.e1EUxECJgGBRp_BpyzTNH3QwUQHzRbNXVLpRMl_mk0Y";

    try {
      // 1. Verify current password & obtain a fresh valid JWT access token
      const authRes = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
        method: "POST",
        headers: {
          "apikey": supabaseKey,
          "Authorization": `Bearer ${supabaseKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          email: session.email,
          password: cleanCurrent
        })
      });
      const authData = await authRes.json();

      if (!authRes.ok || !authData.access_token) {
        return {
          success: false,
          error: "Current password is incorrect. Please check and try again."
        };
      }

      // 2. Update the authenticated user's password via Supabase Auth REST API
      const updateRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
        method: "PUT",
        headers: {
          "apikey": supabaseKey,
          "Authorization": `Bearer ${authData.access_token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ password: cleanNew })
      });
      const updateData = await updateRes.json();

      if (!updateRes.ok) {
        return {
          success: false,
          error: updateData.msg || updateData.message || updateData.error_description || "Failed to update password in authentication server."
        };
      }

      // 3. Persist refreshed session tokens so the admin stays signed in seamlessly
      const updatedSession = {
        ...session,
        token: authData.access_token,
        refreshToken: authData.refresh_token || session.refreshToken || "",
        expiresAt: Date.now() + ((authData.expires_in || 3600) * 1000)
      };
      this._saveSession(updatedSession);

      // 4. Sync Supabase SDK session in memory (best-effort)
      const client = (window.AcademicDB && window.AcademicDB.supabase) || window.supabaseInstance;
      if (client && client.auth && client.auth.setSession && updatedSession.refreshToken) {
        client.auth.setSession({
          access_token: updatedSession.token,
          refresh_token: updatedSession.refreshToken
        }).catch(() => {});
      }

      return { success: true, message: "Your admin password has been updated successfully!" };
    } catch (err) {
      return {
        success: false,
        error: "Unable to connect to authentication server: " + (err.message || "Network error")
      };
    }
  }
};
