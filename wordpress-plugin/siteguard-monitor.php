<?php
/**
 * Plugin Name:       SiteGuard Monitoring
 * Plugin URI:        https://github.com/siteguard/siteguard
 * Description:       Signed, read-only status endpoint for the SiteGuard maintenance platform. Does not modify content or settings.
 * Version:           1.0.0
 * Requires at least: 6.0
 * Requires PHP:      7.4
 * Author:            SiteGuard
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       siteguard-monitor
 *
 * Installation
 * ------------
 * 1. Copy this file to wp-content/plugins/siteguard-monitor/siteguard-monitor.php
 *    (or upload the folder as a ZIP through Plugins → Add New → Upload Plugin).
 * 2. Define the shared secret in wp-config.php, above "That's all, stop editing":
 *
 *      define( 'SITEGUARD_SHARED_SECRET', 'paste-the-secret-generated-in-siteguard' );
 *
 * 3. Activate the plugin. No settings are stored in the database.
 * 4. Verify: https://your-site.example/wp-json/siteguard/v1/status should return
 *    HTTP 401 without a valid signature (that is expected).
 *
 * Security notes
 * --------------
 * - The endpoint is authenticated with HMAC-SHA256 over:
 *       <timestamp>\n/wp-json/siteguard/v1/status
 *   using the shared secret. Headers are X-SG-Timestamp and X-SG-Signature.
 * - Requests older than five minutes are rejected, and each signature can be
 *   used only once (replay protection through a short-lived transient).
 * - The plugin only reads data. It never writes files, content, options or posts.
 * - Rotate the secret by generating a new one in SiteGuard and updating
 *   SITEGUARD_SHARED_SECRET in wp-config.php.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'SITEGUARD_MONITOR_VERSION', '1.0.0' );
define( 'SITEGUARD_MONITOR_PATH', '/wp-json/siteguard/v1/status' );
define( 'SITEGUARD_MONITOR_MAX_SKEW', 300 );

add_action(
	'rest_api_init',
	static function () {
		register_rest_route(
			'siteguard/v1',
			'/status',
			array(
				'methods'             => 'GET',
				'callback'            => 'siteguard_monitor_status',
				'permission_callback' => 'siteguard_monitor_verify_signature',
			)
		);
	}
);

/**
 * Verify the HMAC signature supplied by SiteGuard.
 *
 * @param WP_REST_Request $request Incoming request.
 * @return true|WP_Error
 */
function siteguard_monitor_verify_signature( $request ) {
	if ( ! defined( 'SITEGUARD_SHARED_SECRET' ) || '' === (string) SITEGUARD_SHARED_SECRET ) {
		return new WP_Error(
			'siteguard_not_configured',
			'SiteGuard shared secret is not configured.',
			array( 'status' => 503 )
		);
	}

	$timestamp = (string) $request->get_header( 'x-sg-timestamp' );
	$signature = (string) $request->get_header( 'x-sg-signature' );

	if ( '' === $timestamp || '' === $signature ) {
		return new WP_Error( 'siteguard_missing_signature', 'Missing SiteGuard signature headers.', array( 'status' => 401 ) );
	}

	$parsed = strtotime( $timestamp );
	if ( false === $parsed || abs( time() - $parsed ) > SITEGUARD_MONITOR_MAX_SKEW ) {
		return new WP_Error( 'siteguard_stale_signature', 'The SiteGuard request timestamp is outside the allowed window.', array( 'status' => 401 ) );
	}

	$expected = hash_hmac( 'sha256', $timestamp . "\n" . SITEGUARD_MONITOR_PATH, (string) SITEGUARD_SHARED_SECRET );
	if ( ! hash_equals( $expected, strtolower( $signature ) ) ) {
		return new WP_Error( 'siteguard_invalid_signature', 'Invalid SiteGuard signature.', array( 'status' => 401 ) );
	}

	// Replay protection: the same signed request may only be used once.
	$replay_key = 'siteguard_sig_' . substr( hash( 'sha256', $signature ), 0, 40 );
	if ( get_transient( $replay_key ) ) {
		return new WP_Error( 'siteguard_replay', 'This SiteGuard signature has already been used.', array( 'status' => 401 ) );
	}
	set_transient( $replay_key, 1, SITEGUARD_MONITOR_MAX_SKEW );

	return true;
}

/**
 * Build the read-only status payload consumed by SiteGuard.
 *
 * @return WP_REST_Response
 */
function siteguard_monitor_status() {
	global $wpdb;

	$plugins        = array();
	$plugin_updates = get_site_transient( 'update_plugins' );
	$response       = array(
		'pluginVersion' => SITEGUARD_MONITOR_VERSION,
		'wpVersion'     => get_bloginfo( 'version' ),
		'phpVersion'    => PHP_VERSION,
		'phpOutdated'   => version_compare( PHP_VERSION, '8.1', '<' ),
		'siteUrl'       => home_url(),
		'isMultisite'   => is_multisite(),
		'activeTheme'   => wp_get_theme()->get( 'Name' ),
		'plugins'       => array(),
		'themeUpdates'  => array(),
		'dbSizeMb'      => null,
		'backup'        => null,
		'generatedAt'   => gmdate( 'c' ),
	);

	if ( ! function_exists( 'get_plugins' ) ) {
		require_once ABSPATH . 'wp-admin/includes/plugin.php';
	}

	$all_plugins = get_plugins();
	foreach ( $all_plugins as $file => $data ) {
		$update_version = null;
		$has_update     = false;
		if ( is_object( $plugin_updates ) && isset( $plugin_updates->response[ $file ]->new_version ) ) {
			$update_version = (string) $plugin_updates->response[ $file ]->new_version;
			$has_update     = true;
		}
		$plugins[] = array(
			'name'          => isset( $data['Name'] ) ? (string) $data['Name'] : $file,
			'version'       => isset( $data['Version'] ) ? (string) $data['Version'] : '',
			'active'        => is_plugin_active( $file ),
			'hasUpdate'     => $has_update,
			'updateVersion' => $update_version,
		);
	}
	$response['plugins'] = $plugins;

	$theme_updates = get_site_transient( 'update_themes' );
	if ( is_object( $theme_updates ) && ! empty( $theme_updates->response ) && is_array( $theme_updates->response ) ) {
		foreach ( $theme_updates->response as $slug => $data ) {
			$response['themeUpdates'][] = array(
				'slug'          => (string) $slug,
				'name'          => isset( $data['theme'] ) ? (string) $data['theme'] : (string) $slug,
				'version'       => isset( $data['new_version'] ) ? (string) $data['new_version'] : '',
			);
		}
	}

	// Database size, read-only information_schema query.
	$size = $wpdb->get_var(
		$wpdb->prepare(
			'SELECT ROUND(SUM(data_length + index_length) / 1024 / 1024, 2) FROM information_schema.TABLES WHERE table_schema = %s',
			DB_NAME
		)
	);
	if ( null !== $size && is_numeric( $size ) ) {
		$response['dbSizeMb'] = (float) $size;
	}

	/**
	 * Allow a backup plugin to report freshness without SiteGuard writing data.
	 * Return e.g. [ 'lastBackupAt' => '2026-01-01T02:00:00Z', 'provider' => 'UpdraftPlus' ].
	 */
	$backup = apply_filters( 'siteguard_backup_status', null );
	if ( is_array( $backup ) ) {
		$response['backup'] = array(
			'lastBackupAt' => isset( $backup['lastBackupAt'] ) ? (string) $backup['lastBackupAt'] : null,
			'provider'     => isset( $backup['provider'] ) ? (string) $backup['provider'] : null,
		);
	}

	$response = apply_filters( 'siteguard_monitor_status', $response );

	return new WP_REST_Response( $response, 200 );
}
