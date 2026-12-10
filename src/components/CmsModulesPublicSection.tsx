import React from "react";
import {
  Utensils,
  BedDouble,
  GraduationCap,
  ShoppingBag,
  HardHat,
  Users,
  Compass,
  Clock,
  Sparkles,
  Calendar,
  MapPin,
  Tag
} from "lucide-react";
import { GeneratedSite } from "../types";
import { getEnabledModulesForSite } from "../lib/cmsModules";

interface CmsModulesPublicSectionProps {
  site: GeneratedSite;
  isMobileLayout?: boolean;
}

function getFontFamilyClass(style?: string) {
  switch (style) {
    case "serif":
      return "font-serif";
    case "display":
      return "font-sans tracking-tight font-black";
    case "modern":
      return "font-sans uppercase tracking-wider font-semibold";
    default:
      return "font-sans";
  }
}

export default function CmsModulesPublicSection({
  site,
  isMobileLayout = false
}: CmsModulesPublicSectionProps) {
  const enabledModules = getEnabledModulesForSite(site);
  const categoryData = site.cmsState?.categoryData;
  if (!categoryData || enabledModules.length === 0) return null;

  const enabledIds = new Set(enabledModules.map((m) => m.id));
  const sectionPad = isMobileLayout ? "py-10 px-4" : "py-14 px-6 lg:px-8";
  const fontClass = getFontFamilyClass(site.fontStyle);
  const primaryColor = site.primaryColor || "#1e3a8a";
  const accentColor = site.accentColor || "#10b981";

  const blocks: React.ReactNode[] = [];

  // 1. Restaurant Menu
  if (
    enabledIds.has("restaurant_menu") &&
    categoryData.restaurantMenu &&
    categoryData.restaurantMenu.items.length > 0
  ) {
    const items = categoryData.restaurantMenu.items.filter((it) => it.available !== false);
    if (items.length > 0) {
      blocks.push(
        <div key="mod-restaurant-menu" id="module-menu" className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 border-b border-slate-200/80 pb-3">
            <div>
              <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
                <Utensils className="h-3.5 w-3.5" style={{ color: accentColor }} /> Menu Highlights
              </span>
              <h3 className={`${isMobileLayout ? "text-lg" : "text-2xl"} font-bold ${fontClass}`} style={{ color: primaryColor }}>
                Signature Dishes &amp; Pricing
              </h3>
            </div>
          </div>

          <div className={`grid gap-4 ${isMobileLayout ? "grid-cols-1" : "grid-cols-2 lg:grid-cols-3"}`}>
            {items.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-slate-200/80 bg-white overflow-hidden shadow-2xs flex flex-col justify-between"
              >
                {item.imageUrl && (
                  <div className="h-40 w-full overflow-hidden bg-slate-100">
                    <img
                      src={item.imageUrl}
                      alt={item.name}
                      className="w-full h-full object-cover"
                      loading="lazy"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                )}
                <div className="p-4 space-y-2 flex-1 flex flex-col justify-between text-left">
                  <div className="space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="text-sm font-bold text-slate-900">{item.name}</h4>
                      {item.price && (
                        <span className="text-xs font-extrabold whitespace-nowrap" style={{ color: primaryColor }}>
                          {item.price}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                      {item.category}
                      {item.dietaryTag ? ` • ${item.dietaryTag}` : ""}
                    </p>
                    {item.description && (
                      <p className="text-xs text-slate-600 leading-relaxed">{item.description}</p>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      );
    }
  }

  // 2. Hospitality Rooms & Facilities
  if (
    enabledIds.has("hospitality_rooms") &&
    categoryData.hospitalityRooms &&
    (categoryData.hospitalityRooms.rooms.length > 0 || categoryData.hospitalityRooms.facilities.length > 0)
  ) {
    const { rooms, facilities } = categoryData.hospitalityRooms;
    if (rooms.length > 0) {
      blocks.push(
        <div key="mod-hospitality" id="module-rooms" className="space-y-6">
          <div className="border-b border-slate-200/80 pb-3 text-left">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
              <BedDouble className="h-3.5 w-3.5" style={{ color: accentColor }} /> Accommodation
            </span>
            <h3 className={`${isMobileLayout ? "text-lg" : "text-2xl"} font-bold ${fontClass}`} style={{ color: primaryColor }}>
              Rooms, Suites &amp; Guest Facilities
            </h3>
            {facilities.length > 0 && (
              <p className="text-xs text-slate-600 mt-1">
                Guest Facilities: {facilities.join(" • ")}
              </p>
            )}
          </div>

          <div className={`grid gap-4 ${isMobileLayout ? "grid-cols-1" : "grid-cols-2 lg:grid-cols-3"}`}>
            {rooms.map((room) => (
              <div key={room.id} className="rounded-xl border border-slate-200/80 bg-white overflow-hidden shadow-2xs text-left flex flex-col">
                {room.imageUrl && (
                  <div className="h-44 w-full overflow-hidden bg-slate-100">
                    <img
                      src={room.imageUrl}
                      alt={room.name}
                      className="w-full h-full object-cover"
                      loading="lazy"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                )}
                <div className="p-4 space-y-2 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="text-sm font-bold text-slate-900">{room.name}</h4>
                    {room.rateNote && (
                      <span className="text-xs font-bold shrink-0" style={{ color: primaryColor }}>
                        {room.rateNote}
                      </span>
                    )}
                  </div>
                  {room.capacity && (
                    <p className="text-[11px] font-medium text-slate-500">{room.capacity}</p>
                  )}
                  <p className="text-xs text-slate-600 leading-relaxed">{room.description}</p>
                  {room.amenities?.length > 0 && (
                    <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-100">
                      Includes: {room.amenities.join(", ")}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      );
    }
  }

  // 3. School Academics, Admissions & Notices
  if (enabledIds.has("school_academics") && categoryData.schoolAcademics) {
    const { admissionsInfo, admissionsOpen, applicationDeadline, programmes, notices } = categoryData.schoolAcademics;
    if (programmes.length > 0 || notices.length > 0) {
      blocks.push(
        <div key="mod-school" id="module-school" className="space-y-6 text-left">
          <div className="border-b border-slate-200/80 pb-3">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
              <GraduationCap className="h-3.5 w-3.5" style={{ color: accentColor }} /> Academics &amp; Admissions
            </span>
            <h3 className={`${isMobileLayout ? "text-lg" : "text-2xl"} font-bold ${fontClass}`} style={{ color: primaryColor }}>
              Programmes, Admissions &amp; School Notices
            </h3>
          </div>

          <div className="rounded-xl border border-slate-200/80 bg-white p-5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-slate-900">Admissions Information</h4>
              <span
                className="text-[11px] font-bold px-2.5 py-0.5 rounded"
                style={{
                  backgroundColor: admissionsOpen ? `${accentColor}15` : "#f1f5f9",
                  color: admissionsOpen ? accentColor : "#475569"
                }}
              >
                {admissionsOpen ? "Admissions Open" : "Enquiries Only"}
                {applicationDeadline ? ` • Deadline: ${applicationDeadline}` : ""}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{admissionsInfo}</p>
          </div>

          {programmes.length > 0 && (
            <div className={`grid gap-4 ${isMobileLayout ? "grid-cols-1" : "grid-cols-2 lg:grid-cols-3"}`}>
              {programmes.map((prog) => (
                <div key={prog.id} className="rounded-xl border border-slate-200/80 bg-white p-4 space-y-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{prog.level}</span>
                  <h5 className="text-sm font-bold text-slate-900">{prog.name}</h5>
                  <p className="text-xs text-slate-600 leading-relaxed">{prog.summary}</p>
                  {prog.requirements && (
                    <p className="text-[11px] text-slate-500 pt-1">Requirements: {prog.requirements}</p>
                  )}
                </div>
              ))}
            </div>
          )}

          {notices.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Official School Notices</h4>
              <div className={`grid gap-3 ${isMobileLayout ? "grid-cols-1" : "grid-cols-2"}`}>
                {notices.map((notice) => (
                  <div
                    key={notice.id}
                    className={`rounded-xl border p-4 space-y-1 ${
                      notice.urgent ? "border-amber-300 bg-amber-50/50" : "border-slate-200/80 bg-white"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h5 className="text-xs sm:text-sm font-bold text-slate-900">{notice.title}</h5>
                      <span className="text-[11px] font-mono text-slate-500">{notice.date}</span>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{notice.body}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      );
    }
  }

  // 4. Retail Product Catalogue
  if (
    enabledIds.has("retail_catalog") &&
    categoryData.retailCatalog &&
    categoryData.retailCatalog.products.length > 0
  ) {
    blocks.push(
      <div key="mod-retail" id="module-catalog" className="space-y-6 text-left">
        <div className="border-b border-slate-200/80 pb-3">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
            <ShoppingBag className="h-3.5 w-3.5" style={{ color: accentColor }} /> Product Catalogue
          </span>
          <h3 className={`${isMobileLayout ? "text-lg" : "text-2xl"} font-bold ${fontClass}`} style={{ color: primaryColor }}>
            Featured Products &amp; Availability
          </h3>
        </div>

        <div className={`grid gap-4 ${isMobileLayout ? "grid-cols-1" : "grid-cols-2 lg:grid-cols-3"}`}>
          {categoryData.retailCatalog.products.map((prod) => (
            <div key={prod.id} className="rounded-xl border border-slate-200/80 bg-white overflow-hidden shadow-2xs flex flex-col justify-between">
              {prod.imageUrl && (
                <div className="h-44 w-full overflow-hidden bg-slate-100">
                  <img src={prod.imageUrl} alt={prod.name} className="w-full h-full object-cover" loading="lazy" referrerPolicy="no-referrer" />
                </div>
              )}
              <div className="p-4 space-y-2 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <h4 className="text-sm font-bold text-slate-900">{prod.name}</h4>
                  <span className="text-xs font-extrabold whitespace-nowrap" style={{ color: primaryColor }}>{prod.price}</span>
                </div>
                <p className="text-[11px] font-medium text-slate-400 uppercase tracking-wide">
                  {prod.category}
                  {prod.sku ? ` • SKU: ${prod.sku}` : ""}
                </p>
                <p className="text-xs text-slate-600 leading-relaxed">{prod.description}</p>
                {prod.stockStatus && (
                  <p className="text-[11px] font-semibold text-slate-500 pt-1">
                    {prod.stockStatus === "in_stock"
                      ? "In Stock"
                      : prod.stockStatus === "low_stock"
                        ? "Limited Stock"
                        : "Available on Order"}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // 5. Construction Portfolio & Completed Projects
  if (
    enabledIds.has("construction_portfolio") &&
    categoryData.constructionPortfolio &&
    categoryData.constructionPortfolio.projects.length > 0
  ) {
    blocks.push(
      <div key="mod-construction" id="module-projects" className="space-y-6 text-left">
        <div className="border-b border-slate-200/80 pb-3">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
            <HardHat className="h-3.5 w-3.5" style={{ color: accentColor }} /> Project Portfolio
          </span>
          <h3 className={`${isMobileLayout ? "text-lg" : "text-2xl"} font-bold ${fontClass}`} style={{ color: primaryColor }}>
            Completed Projects &amp; Site Highlights
          </h3>
        </div>

        <div className={`grid gap-4 ${isMobileLayout ? "grid-cols-1" : "grid-cols-2 lg:grid-cols-3"}`}>
          {categoryData.constructionPortfolio.projects.map((proj) => (
            <div key={proj.id} className="rounded-xl border border-slate-200/80 bg-white overflow-hidden shadow-2xs">
              {proj.imageUrl && (
                <div className="h-44 w-full overflow-hidden bg-slate-100">
                  <img src={proj.imageUrl} alt={proj.title} className="w-full h-full object-cover" loading="lazy" referrerPolicy="no-referrer" />
                </div>
              )}
              <div className="p-4 space-y-1.5">
                <h4 className="text-sm font-bold text-slate-900">{proj.title}</h4>
                <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1">
                  <MapPin className="h-3 w-3 shrink-0" />
                  <span>{proj.location}</span>
                  {proj.completionYear ? ` • ${proj.completionYear}` : ""}
                </p>
                {proj.clientSector && (
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{proj.clientSector}</p>
                )}
                <p className="text-xs text-slate-600 leading-relaxed pt-1">{proj.scopeSummary}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // 6. Team & Practitioner Profiles
  if (
    enabledIds.has("team_profiles") &&
    categoryData.teamProfiles &&
    categoryData.teamProfiles.members.length > 0
  ) {
    blocks.push(
      <div key="mod-team" id="module-team" className="space-y-6 text-left">
        <div className="border-b border-slate-200/80 pb-3">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
            <Users className="h-3.5 w-3.5" style={{ color: accentColor }} /> Meet Our Specialists
          </span>
          <h3 className={`${isMobileLayout ? "text-lg" : "text-2xl"} font-bold ${fontClass}`} style={{ color: primaryColor }}>
            Team &amp; Practitioner Profiles
          </h3>
        </div>

        <div className={`grid gap-4 ${isMobileLayout ? "grid-cols-1" : "grid-cols-2 lg:grid-cols-3"}`}>
          {categoryData.teamProfiles.members.map((member) => (
            <div key={member.id} className="rounded-xl border border-slate-200/80 bg-white p-4 space-y-2.5 shadow-2xs">
              <div className="flex items-center gap-3">
                {member.imageUrl ? (
                  <img
                    src={member.imageUrl}
                    alt={member.name}
                    className="h-12 w-12 rounded-xl object-cover shrink-0 bg-slate-100"
                    loading="lazy"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div
                    className="h-12 w-12 rounded-xl flex items-center justify-center text-white font-bold text-sm shrink-0"
                    style={{ backgroundColor: primaryColor }}
                  >
                    {member.name.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-slate-900 truncate">{member.name}</h4>
                  <p className="text-xs font-semibold" style={{ color: accentColor }}>{member.roleTitle}</p>
                </div>
              </div>
              {member.qualifications && (
                <p className="text-[11px] font-medium text-slate-500">{member.qualifications}</p>
              )}
              <p className="text-xs text-slate-600 leading-relaxed">{member.bio}</p>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // 7. Tourism Destinations & Tours
  if (
    enabledIds.has("tourism_tours") &&
    categoryData.tourismTours &&
    categoryData.tourismTours.tours.length > 0
  ) {
    blocks.push(
      <div key="mod-tourism" id="module-tours" className="space-y-6 text-left">
        <div className="border-b border-slate-200/80 pb-3">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
            <Compass className="h-3.5 w-3.5" style={{ color: accentColor }} /> Guided Experiences
          </span>
          <h3 className={`${isMobileLayout ? "text-lg" : "text-2xl"} font-bold ${fontClass}`} style={{ color: primaryColor }}>
            Destinations, Tours &amp; Travel Experiences
          </h3>
        </div>

        <div className={`grid gap-4 ${isMobileLayout ? "grid-cols-1" : "grid-cols-2 lg:grid-cols-3"}`}>
          {categoryData.tourismTours.tours.map((tour) => (
            <div key={tour.id} className="rounded-xl border border-slate-200/80 bg-white overflow-hidden shadow-2xs">
              {tour.imageUrl && (
                <div className="h-44 w-full overflow-hidden bg-slate-100">
                  <img src={tour.imageUrl} alt={tour.title} className="w-full h-full object-cover" loading="lazy" referrerPolicy="no-referrer" />
                </div>
              )}
              <div className="p-4 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <h4 className="text-sm font-bold text-slate-900">{tour.title}</h4>
                  {tour.priceNote && <span className="text-xs font-bold shrink-0" style={{ color: primaryColor }}>{tour.priceNote}</span>}
                </div>
                <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
                  <Calendar className="h-3 w-3 shrink-0" />
                  <span>{tour.destination}{tour.duration ? ` • ${tour.duration}` : ""}</span>
                </p>
                <p className="text-xs text-slate-600 leading-relaxed">{tour.highlights}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // 8. Custom Extensible Modules
  for (const mod of enabledModules) {
    if (mod.dataKey !== "customModules") continue;
    const customData = categoryData.customModules?.[mod.id];
    if (!customData || customData.entries.length === 0) continue;
    blocks.push(
      <div key={`mod-custom-${mod.id}`} id={mod.sectionAnchor} className="space-y-6 text-left">
        <div className="border-b border-slate-200/80 pb-3">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
            <Sparkles className="h-3.5 w-3.5" style={{ color: accentColor }} /> Specialty Highlight
          </span>
          <h3 className={`${isMobileLayout ? "text-lg" : "text-2xl"} font-bold ${fontClass}`} style={{ color: primaryColor }}>
            {customData.moduleLabel}
          </h3>
        </div>
        <div className={`grid gap-4 ${isMobileLayout ? "grid-cols-1" : "grid-cols-2 lg:grid-cols-3"}`}>
          {customData.entries.map((entry) => (
            <div key={entry.id} className="rounded-xl border border-slate-200/80 bg-white overflow-hidden shadow-2xs p-4 space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <h4 className="text-sm font-bold text-slate-900">{entry.title}</h4>
                {entry.priceOrMeta && <span className="text-xs font-bold" style={{ color: primaryColor }}>{entry.priceOrMeta}</span>}
              </div>
              {entry.subtitle && <p className="text-[11px] font-medium text-slate-500">{entry.subtitle}</p>}
              <p className="text-xs text-slate-600 leading-relaxed">{entry.description}</p>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // 9. Operating Hours (rendered if enabled and has schedule)
  if (
    enabledIds.has("operating_hours") &&
    categoryData.operatingHours &&
    categoryData.operatingHours.schedule.length > 0 &&
    blocks.length > 0
  ) {
    blocks.push(
      <div key="mod-hours" id="module-hours" className="rounded-2xl border border-slate-200/80 bg-white p-5 space-y-3 text-left">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Clock className="h-4 w-4" style={{ color: accentColor }} /> Operating &amp; Opening Hours
          </h4>
          {categoryData.operatingHours.timezoneNote && (
            <span className="text-[11px] font-medium text-slate-500">{categoryData.operatingHours.timezoneNote}</span>
          )}
        </div>
        <div className={`grid gap-2 ${isMobileLayout ? "grid-cols-1" : "grid-cols-2 sm:grid-cols-4 lg:grid-cols-7"}`}>
          {categoryData.operatingHours.schedule.map((row) => (
            <div key={row.day} className="rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs">
              <p className="font-bold text-slate-800">{row.day.slice(0, 3)}</p>
              <p className="text-[11px] text-slate-600 font-mono">
                {row.closed ? "Closed" : `${row.openTime}–${row.closeTime}`}
              </p>
            </div>
          ))}
        </div>
        {categoryData.operatingHours.emergencyContactNote && (
          <p className="text-xs text-slate-500 flex items-center gap-1.5 pt-1">
            <Tag className="h-3.5 w-3.5 shrink-0" />
            <span>{categoryData.operatingHours.emergencyContactNote}</span>
          </p>
        )}
      </div>
    );
  }

  if (blocks.length === 0) return null;

  return (
    <section className={`${sectionPad} bg-slate-50/50 border-t border-slate-200/60 w-full`}>
      <div className="max-w-5xl mx-auto space-y-12">{blocks}</div>
    </section>
  );
}
