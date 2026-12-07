import { Router } from 'express';
import * as ctrl from '../controllers/gisController.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

router.get('/health', ctrl.health);

router.get('/auth/captcha', ctrl.getCaptcha);
router.post('/auth/register', ctrl.register);
router.post('/auth/builtin-login', ctrl.builtinLogin);
router.post('/auth/login', ctrl.login);
router.post('/auth/claim-account', ctrl.claimAccount);
router.get('/auth/unclaimed-accounts', ctrl.getUnclaimedAccounts);
router.get('/auth/builtin-roles', ctrl.getBuiltinRoles);

router.get('/gis/overview', ctrl.getOverview);
router.post('/gis/detect-zone', ctrl.detectZone);
router.get('/gis/geocode', ctrl.geocodeLocation);
router.get('/gis/reverse-geocode', ctrl.reverseGeocode);

router.post('/zones', requireAuth, requireRole('ADMIN'), ctrl.createZone);
router.put('/zones/:id', requireAuth, requireRole('ADMIN'), ctrl.updateZone);
router.delete('/zones/:id', requireAuth, requireRole('ADMIN'), ctrl.deleteZone);

router.post('/stations', requireAuth, requireRole('ADMIN'), ctrl.createStation);
router.put('/stations/:id', requireAuth, requireRole('OFFICER', 'ADMIN'), ctrl.updateStation);
router.delete('/stations/:id', requireAuth, requireRole('ADMIN'), ctrl.deleteStation);

router.post('/shelters', requireAuth, requireRole('ADMIN'), ctrl.createShelter);
router.put('/shelters/:id', requireAuth, requireRole('OFFICER', 'ADMIN'), ctrl.updateShelter);
router.delete('/shelters/:id', requireAuth, requireRole('ADMIN'), ctrl.deleteShelter);

router.post('/reports', requireAuth, requireRole('CITIZEN', 'OFFICER', 'ADMIN'), ctrl.createReport);
router.patch('/reports/:id/status', requireAuth, requireRole('OFFICER', 'ADMIN'), ctrl.updateReportStatus);
router.delete('/reports/:id', requireAuth, ctrl.deleteReport);

router.get('/users', requireAuth, requireRole('ADMIN'), ctrl.listUsers);
router.patch('/users/:id/role', requireAuth, requireRole('ADMIN'), ctrl.updateUserRole);
router.delete('/users/:id', requireAuth, requireRole('ADMIN'), ctrl.deleteUser);

export default router;
