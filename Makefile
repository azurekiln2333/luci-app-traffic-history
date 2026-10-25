include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-traffic-history
PKG_VERSION:=1.4.0
PKG_RELEASE:=1
PKG_LICENSE:=MIT
PKGARCH:=all

include $(INCLUDE_DIR)/package.mk

define Package/luci-app-traffic-history
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=3. Applications
  TITLE:=Persistent daily uplink traffic history
  DEPENDS:=+luci-base +rpcd-mod-file +vnstat2
  PKGARCH:=all
endef

define Package/luci-app-traffic-history/description
  Daily WAN and cellular upload/download history with persistent vnStat 2 storage,
  a LuCI chart and table, interface filters, and additive CSV import/export.
endef

define Build/Compile
endef

define Package/luci-app-traffic-history/conffiles
/etc/config/traffic_history
/etc/traffic-history/vnstat.conf
endef

define Package/luci-app-traffic-history/install
	$(INSTALL_DIR) $(1)/www $(1)/etc $(1)/usr
	$(CP) ./root/* $(1)/
	$(CP) ./htdocs/* $(1)/www/
	chmod 0755 $(1)/etc/init.d/traffic_history $(1)/usr/libexec/traffic-history-*
endef

define Package/luci-app-traffic-history/postinst
#!/bin/sh
[ -n "$$IPKG_INSTROOT" ] && exit 0
exec /usr/libexec/traffic-history-install
endef

define Package/luci-app-traffic-history/prerm
#!/bin/sh
[ -n "$$IPKG_INSTROOT" ] && exit 0
if /etc/init.d/traffic_history running; then
	/etc/init.d/traffic_history stop
fi
/etc/init.d/traffic_history disable
exit 0
endef

$(eval $(call BuildPackage,luci-app-traffic-history))
